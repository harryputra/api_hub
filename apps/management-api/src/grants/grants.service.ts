import {
  ApiProblem,
  type BootstrapGrantRequest,
  type BootstrapGrantResponse,
  type GrantAction,
  type GrantActionRequest,
  type GrantSummary,
} from '@apihub/contracts';
import {
  createBootstrapGrant,
  findApplicationAccessContext,
  findGrantAccessContext,
  getGrantSummary,
  isActiveApplicationMember,
  listApplicationGrants,
  transitionGrant,
  type PrismaClient,
} from '@apihub/db';
import { Inject, Injectable } from '@nestjs/common';
import { actorContext, type RequestActor } from '../auth/current-actor.decorator.js';
import { PolicyPublisher } from '../policy/policy-publisher.js';
import { PRISMA } from '../tokens.js';
import { applicationGrantScope, canReadGrant, decideGrantAction } from './grant-authorization.js';

/** Respons API-26 aksi grant; `policy_generation` `null` bila environment belum punya client. */
export interface GrantActionResponse {
  readonly grant: GrantSummary;
  readonly policy_generation: number | null;
}

export interface GrantListResponse {
  readonly data: readonly GrantSummary[];
}

const RESUME_SEPARATION_DETAIL =
  'Pemisahan tugas: grant aplikasi tempat Anda menjadi anggota tidak dapat Anda pulihkan sendiri.';

/**
 * Kasus pakai grant Management API (SDD §5.2). Peran dan kepemilikan diperiksa di sini terhadap
 * data basis data; grant yang tidak boleh dilihat menghasilkan 404 (SDD §8.2 aturan 2).
 */
@Injectable()
export class GrantsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyPublisher) private readonly publisher: PolicyPublisher,
  ) {}

  async bootstrap(
    actor: RequestActor,
    request: BootstrapGrantRequest,
  ): Promise<BootstrapGrantResponse> {
    const result = await createBootstrapGrant(this.prisma, { request, actor: actorContext(actor) });
    await this.publisher.publishAfterCommit(result.clientId);
    return {
      grant: result.grant,
      access_request_id: result.accessRequestId,
      policy_generation: result.policyGeneration,
    };
  }

  async list(actor: RequestActor, applicationId: string): Promise<GrantListResponse> {
    const { principal } = actor;
    const application = await findApplicationAccessContext(
      this.prisma,
      applicationId,
      principal.userId,
    );
    const scope = application
      ? applicationGrantScope(principal, application, application.isMember)
      : null;
    if (!scope) throw new ApiProblem('NOT_FOUND');
    const data = await listApplicationGrants(
      this.prisma,
      applicationId,
      scope.productDomainIds ? { productDomainIds: scope.productDomainIds } : {},
    );
    return { data };
  }

  async get(actor: RequestActor, grantId: string): Promise<GrantSummary> {
    const context = await findGrantAccessContext(this.prisma, grantId);
    if (!context) throw new ApiProblem('NOT_FOUND');
    const isMember = await isActiveApplicationMember(
      this.prisma,
      context.applicationId,
      actor.principal.userId,
    );
    if (!canReadGrant(actor.principal, context, isMember)) throw new ApiProblem('NOT_FOUND');
    const summary = await getGrantSummary(this.prisma, grantId);
    if (!summary) throw new ApiProblem('NOT_FOUND');
    return summary;
  }

  async transition(
    actor: RequestActor,
    grantId: string,
    action: GrantAction,
    request: GrantActionRequest,
  ): Promise<GrantActionResponse> {
    const result = await transitionGrant(this.prisma, {
      grantId,
      action,
      reason: request.reason,
      ...(request.expected_version !== undefined
        ? { expectedVersion: request.expected_version }
        : {}),
      actor: actorContext(actor),
      authorize: async (context, db) => {
        const isMember = await isActiveApplicationMember(
          db,
          context.applicationId,
          actor.principal.userId,
        );
        const decision = decideGrantAction(actor.principal, action, context, isMember);
        if (decision === 'not_found') throw new ApiProblem('NOT_FOUND');
        if (decision === 'forbidden') throw new ApiProblem('FORBIDDEN');
        if (decision === 'separation_of_duties')
          throw new ApiProblem('FORBIDDEN', { detail: RESUME_SEPARATION_DETAIL });
      },
    });
    await this.publisher.publishAfterCommit(result.clientId);
    return { grant: result.grant, policy_generation: result.policyGeneration };
  }
}
