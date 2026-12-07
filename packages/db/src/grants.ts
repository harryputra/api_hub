import {
  ApiProblem,
  ENVIRONMENTS,
  GRANT_STATUSES,
  keycloakClientIdFor,
  type BootstrapGrantRequest,
  type ConstraintInput,
  type GrantAction,
  type GrantStatus,
  type GrantSummary,
  type ProductEnvironment,
} from '@apihub/contracts';
import { writeAudit } from './audit.js';
import { isUniqueViolation, type DbClient, type Prisma, type PrismaClient } from './client.js';
import { newId } from './ids.js';
import { enqueueOutbox } from './outbox.js';

/** Pelaku tindakan control plane; `userId` adalah `users.id`, bukan `sub` token. */
export interface ActorContext {
  readonly userId: string;
  readonly requestId?: string;
  readonly sourceIp?: string;
}

/** Tabel transisi grant (SDD §5.7). Transisi lain menghasilkan 409 `INVALID_TRANSITION`. */
export const GRANT_TRANSITIONS = {
  suspend: {
    from: ['active'],
    to: 'suspended',
    auditAction: 'grant.suspended',
    verb: 'ditangguhkan',
  },
  resume: { from: ['suspended'], to: 'active', auditAction: 'grant.resumed', verb: 'dipulihkan' },
  revoke: {
    from: ['active', 'suspended'],
    to: 'revoked',
    auditAction: 'grant.revoked',
    verb: 'dicabut',
  },
} as const satisfies Record<
  GrantAction,
  { from: readonly GrantStatus[]; to: GrantStatus; auditAction: string; verb: string }
>;

export function nextGrantStatus(current: GrantStatus, action: GrantAction): GrantStatus | null {
  const rule = GRANT_TRANSITIONS[action];
  return (rule.from as readonly GrantStatus[]).includes(current) ? rule.to : null;
}

function asGrantStatus(value: string): GrantStatus {
  if ((GRANT_STATUSES as readonly string[]).includes(value)) return value as GrantStatus;
  throw new Error(`Status grant tidak dikenal di basis data: ${value}`);
}

function asEnvironment(value: string): ProductEnvironment {
  if ((ENVIRONMENTS as readonly string[]).includes(value)) return value as ProductEnvironment;
  throw new Error(`Environment tidak dikenal di basis data: ${value}`);
}

const grantSummaryInclude = {
  product: { select: { code: true, domainId: true } },
  appEnvironment: {
    select: {
      environment: true,
      oauthClients: {
        where: { status: { not: 'revoked' } },
        select: { keycloakClientId: true },
        take: 1,
      },
    },
  },
} satisfies Prisma.AccessGrantInclude;

type GrantWithSummary = Prisma.AccessGrantGetPayload<{ include: typeof grantSummaryInclude }>;

function toGrantSummary(grant: GrantWithSummary): GrantSummary {
  return {
    id: grant.id,
    application_id: grant.applicationId,
    environment: asEnvironment(grant.appEnvironment.environment),
    product: grant.product.code,
    status: asGrantStatus(grant.status),
    valid_from: grant.validFrom.toISOString(),
    valid_until: grant.validUntil.toISOString(),
    version: grant.version,
    keycloak_client_id: grant.appEnvironment.oauthClients[0]?.keycloakClientId ?? null,
    access_request_id: grant.accessRequestId,
  };
}

export async function getGrantSummary(db: DbClient, grantId: string): Promise<GrantSummary | null> {
  const grant = await db.accessGrant.findUnique({
    where: { id: grantId },
    include: grantSummaryInclude,
  });
  return grant ? toGrantSummary(grant) : null;
}

export interface ListGrantsOptions {
  /** Bila diisi, hanya grant untuk produk di domain ini (Data Owner). */
  readonly productDomainIds?: readonly string[];
}

export async function listApplicationGrants(
  db: DbClient,
  applicationId: string,
  options: ListGrantsOptions = {},
): Promise<GrantSummary[]> {
  const grants = await db.accessGrant.findMany({
    where: {
      applicationId,
      ...(options.productDomainIds
        ? { product: { domainId: { in: [...options.productDomainIds] } } }
        : {}),
    },
    include: grantSummaryInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  return grants.map(toGrantSummary);
}

/** Atribut grant yang dibutuhkan pemeriksaan wewenang (peran, domain, kepemilikan). */
export interface GrantAccessContext {
  readonly grantId: string;
  readonly applicationId: string;
  readonly appEnvironmentId: string;
  readonly productCode: string;
  readonly productDomainId: string;
  readonly status: GrantStatus;
  readonly version: number;
  readonly validUntil: Date;
}

export async function findGrantAccessContext(
  db: DbClient,
  grantId: string,
): Promise<GrantAccessContext | null> {
  const grant = await db.accessGrant.findUnique({
    where: { id: grantId },
    select: {
      id: true,
      applicationId: true,
      appEnvironmentId: true,
      status: true,
      version: true,
      validUntil: true,
      product: { select: { code: true, domainId: true } },
    },
  });
  if (!grant) return null;
  return {
    grantId: grant.id,
    applicationId: grant.applicationId,
    appEnvironmentId: grant.appEnvironmentId,
    productCode: grant.product.code,
    productDomainId: grant.product.domainId,
    status: asGrantStatus(grant.status),
    version: grant.version,
    validUntil: grant.validUntil,
  };
}

export interface ApplicationAccessContext {
  readonly applicationId: string;
  /** Pengguna anggota aktif aplikasi (App Owner atau Developer). */
  readonly isMember: boolean;
  /** Domain produk yang pernah dimohonkan atau diberikan untuk aplikasi ini. */
  readonly productDomainIds: readonly string[];
}

export async function findApplicationAccessContext(
  db: DbClient,
  applicationId: string,
  userId: string | null,
): Promise<ApplicationAccessContext | null> {
  const application = await db.application.findUnique({
    where: { id: applicationId },
    select: { id: true },
  });
  if (!application) return null;
  const membership = userId
    ? await db.appMembership.findUnique({
        where: { applicationId_userId: { applicationId, userId } },
        select: { status: true },
      })
    : null;
  const products = await db.apiProduct.findMany({
    where: {
      OR: [
        { grants: { some: { applicationId } } },
        { requestItems: { some: { request: { applicationId } } } },
      ],
    },
    select: { domainId: true },
  });
  return {
    applicationId,
    isMember: membership?.status === 'active',
    productDomainIds: [...new Set(products.map((product) => product.domainId))],
  };
}

export async function isActiveApplicationMember(
  db: DbClient,
  applicationId: string,
  userId: string,
): Promise<boolean> {
  const membership = await db.appMembership.findUnique({
    where: { applicationId_userId: { applicationId, userId } },
    select: { status: true },
  });
  return membership?.status === 'active';
}

interface BumpedClient {
  readonly clientId: string;
  readonly generation: number;
}

/**
 * Menaikkan `policy_generation` client hidup environment aplikasi dalam transaksi yang sama
 * dengan perubahan grant (ADR-003). Mengembalikan `null` bila environment belum punya client.
 */
async function bumpClientGeneration(
  tx: DbClient,
  appEnvironmentId: string,
): Promise<BumpedClient | null> {
  const rows = await tx.$queryRaw<{ keycloak_client_id: string; policy_generation: bigint }[]>`
    UPDATE oauth_clients
    SET policy_generation = policy_generation + 1, updated_at = now()
    WHERE app_environment_id = ${appEnvironmentId}::uuid AND status <> 'revoked'
    RETURNING keycloak_client_id, policy_generation`;
  const row = rows[0];
  if (!row) return null;
  return { clientId: row.keycloak_client_id, generation: Number(row.policy_generation) };
}

export interface GrantChangeResult {
  readonly grant: GrantSummary;
  /** `client_id` yang snapshot-nya harus diterbitkan ulang; `null` bila belum ada client. */
  readonly clientId: string | null;
  readonly policyGeneration: number | null;
}

export interface TransitionGrantParams {
  readonly grantId: string;
  readonly action: GrantAction;
  readonly reason: string;
  /** Optimistic lock: bila diisi harus sama dengan `version` grant saat ini. */
  readonly expectedVersion?: number;
  readonly actor: ActorContext;
  /**
   * Pemeriksaan wewenang di dalam transaksi yang sama, setelah grant dimuat; `db` adalah klien
   * transaksi itu (misalnya untuk memeriksa keanggotaan). Lempar `ApiProblem` untuk menolak;
   * grant yang tidak boleh dilihat pengguna harus menjadi 404.
   */
  readonly authorize?: (context: GrantAccessContext, db: DbClient) => void | Promise<void>;
  readonly now?: Date;
}

export interface TransitionGrantResult extends GrantChangeResult {
  readonly from: GrantStatus;
  readonly to: GrantStatus;
}

/**
 * Satu-satunya jalur transisi grant (SDD §5.2): perubahan status, kenaikan generation client,
 * audit, dan event outbox `grant.status_changed` dalam satu transaksi.
 */
export async function transitionGrant(
  db: PrismaClient,
  params: TransitionGrantParams,
): Promise<TransitionGrantResult> {
  const now = params.now ?? new Date();
  const rule = GRANT_TRANSITIONS[params.action];
  try {
    return await db.$transaction(async (tx) => {
      const context = await findGrantAccessContext(tx, params.grantId);
      if (!context) throw new ApiProblem('NOT_FOUND');
      await params.authorize?.(context, tx);
      if (params.expectedVersion !== undefined && params.expectedVersion !== context.version) {
        throw new ApiProblem('CONFLICT', {
          detail: 'Versi grant telah berubah; muat ulang lalu coba lagi.',
        });
      }
      const next = nextGrantStatus(context.status, params.action);
      if (!next) {
        throw new ApiProblem('INVALID_TRANSITION', {
          detail: `Grant berstatus ${context.status} tidak dapat ${rule.verb}.`,
        });
      }
      if (params.action === 'resume' && context.validUntil.getTime() <= now.getTime()) {
        throw new ApiProblem('INVALID_TRANSITION', {
          detail: 'Masa berlaku grant sudah lewat; ajukan perpanjangan.',
        });
      }
      const updated = await tx.accessGrant.updateMany({
        where: { id: context.grantId, version: context.version, status: context.status },
        data: {
          status: next,
          statusReason: params.reason,
          statusChangedBy: params.actor.userId,
          statusChangedAt: now,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) {
        throw new ApiProblem('CONFLICT', {
          detail: 'Grant diubah pihak lain; muat ulang lalu coba lagi.',
        });
      }
      const client = await bumpClientGeneration(tx, context.appEnvironmentId);
      await writeAudit(tx, {
        actorType: 'user',
        actorId: params.actor.userId,
        action: rule.auditAction,
        targetType: 'grant',
        targetId: context.grantId,
        outcome: 'success',
        reason: params.reason,
        ...(params.actor.requestId ? { requestId: params.actor.requestId } : {}),
        ...(params.actor.sourceIp ? { sourceIp: params.actor.sourceIp } : {}),
        metadata: {
          application_id: context.applicationId,
          product: context.productCode,
          from: context.status,
          to: next,
          version: context.version + 1,
          client_id: client?.clientId ?? null,
          policy_generation: client?.generation ?? null,
        },
        occurredAt: now,
      });
      await enqueueOutbox(tx, {
        aggregateType: 'grant',
        aggregateId: context.grantId,
        eventType: 'grant.status_changed',
        payload: {
          grant_id: context.grantId,
          application_id: context.applicationId,
          product: context.productCode,
          from: context.status,
          to: next,
          client_id: client?.clientId ?? null,
          policy_generation: client?.generation ?? null,
        },
        occurredAt: now,
      });
      const grant = await tx.accessGrant.findUniqueOrThrow({
        where: { id: context.grantId },
        include: grantSummaryInclude,
      });
      return {
        grant: toGrantSummary(grant),
        clientId: client?.clientId ?? null,
        policyGeneration: client?.generation ?? null,
        from: context.status,
        to: next,
      };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiProblem('CONFLICT', {
        detail: 'Sudah ada grant aktif lain untuk produk dan environment ini.',
        cause: error,
      });
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Grant bootstrap R0 (API-30)
// ---------------------------------------------------------------------------

function invalidBody(path: string, message: string): ApiProblem {
  return new ApiProblem('INVALID_BODY', { detail: `${path}: ${message}` });
}

interface ResolvedConstraint {
  readonly attributeId: string;
  readonly operator: ConstraintInput['op'];
  readonly operand: ConstraintInput['value'];
}

interface ResolvedResource {
  readonly code: string;
  readonly fieldIds: readonly string[];
  readonly constraints: readonly ResolvedConstraint[];
}

interface ResolvedCatalog {
  readonly productId: string;
  readonly productCode: string;
  readonly productDomainId: string;
  readonly scopes: readonly { readonly id: string; readonly code: string }[];
  readonly resources: readonly ResolvedResource[];
}

interface CatalogAttribute {
  readonly id: string;
  readonly attribute: string;
  readonly dataType: string;
  readonly operators: readonly string[];
}

function validateConstraintInput(
  attribute: CatalogAttribute,
  constraint: ConstraintInput,
  path: string,
): void {
  if (!attribute.operators.includes(constraint.op)) {
    throw invalidBody(
      path,
      `operator ${constraint.op} tidak diizinkan untuk atribut ${attribute.attribute}.`,
    );
  }
  const isList = Array.isArray(constraint.value);
  if (constraint.op === 'in' && !isList)
    throw invalidBody(path, 'operator in membutuhkan larik nilai.');
  if (constraint.op !== 'in' && isList)
    throw invalidBody(path, `operator ${constraint.op} membutuhkan satu nilai.`);
  const values: readonly (string | number)[] = Array.isArray(constraint.value)
    ? constraint.value
    : [constraint.value];
  const expectedType = attribute.dataType === 'integer' ? 'number' : 'string';
  if (!values.every((value) => typeof value === expectedType)) {
    throw invalidBody(path, `tipe nilai tidak sesuai atribut ${attribute.attribute}.`);
  }
}

async function resolveCatalog(
  tx: DbClient,
  request: BootstrapGrantRequest,
): Promise<ResolvedCatalog> {
  const product = await tx.apiProduct.findUnique({
    where: { code: request.product },
    include: {
      scopes: { select: { id: true, code: true } },
      resources: {
        include: {
          fields: { select: { id: true, name: true, classificationCode: true } },
          constraintAttributes: {
            select: { id: true, attribute: true, dataType: true, operators: true },
          },
        },
      },
    },
  });
  if (!product || product.lifecycleStatus !== 'published') {
    throw invalidBody('product', 'produk tidak dikenal atau belum diterbitkan.');
  }

  const scopes = [...new Set(request.scopes)].map((code, index) => {
    const scope = product.scopes.find((candidate) => candidate.code === code);
    if (!scope) throw invalidBody(`scopes[${index}]`, 'scope tidak termasuk produk ini.');
    return scope;
  });

  const resources = Object.entries(request.resources).map(
    ([code, grantResource]): ResolvedResource => {
      const resource = product.resources.find((candidate) => candidate.code === code);
      if (!resource) throw invalidBody(`resources.${code}`, 'resource tidak termasuk produk ini.');
      const fieldIds = [...new Set(grantResource.fields)].map((name, index) => {
        const field = resource.fields.find((candidate) => candidate.name === name);
        if (!field)
          throw invalidBody(
            `resources.${code}.fields[${index}]`,
            'field tidak ada di katalog resource.',
          );
        // Field Rahasia tidak dibuka lewat API pada R0–R2 (SDD §8.3).
        if (field.classificationCode === 'CONFIDENTIAL') {
          throw invalidBody(
            `resources.${code}.fields[${index}]`,
            'field Rahasia tidak dapat diberikan.',
          );
        }
        return field.id;
      });
      const constraints = grantResource.constraints.map((constraint, index): ResolvedConstraint => {
        const path = `resources.${code}.constraints[${index}]`;
        const attribute = resource.constraintAttributes.find(
          (candidate) => candidate.attribute === constraint.attribute,
        );
        if (!attribute) throw invalidBody(path, 'atribut batas tidak dikenal untuk resource ini.');
        validateConstraintInput(attribute, constraint, path);
        return { attributeId: attribute.id, operator: constraint.op, operand: constraint.value };
      });
      return { code, fieldIds, constraints };
    },
  );

  return {
    productId: product.id,
    productCode: product.code,
    productDomainId: product.domainId,
    scopes,
    resources,
  };
}

/** Versi kebijakan yang berlaku saat approval (TBL-22 `policy_version_id`). */
async function activePolicyVersion(tx: DbClient, now: Date): Promise<{ id: string; code: string }> {
  const version = await tx.policyVersion.findFirst({
    where: { effectiveAt: { lte: now } },
    orderBy: { effectiveAt: 'desc' },
    select: { id: true, code: true },
  });
  if (!version) {
    throw new Error('Belum ada versi kebijakan yang berlaku; jalankan seed esensial.');
  }
  return version;
}

export interface BootstrapGrantParams {
  readonly request: BootstrapGrantRequest;
  readonly actor: ActorContext;
  readonly now?: Date;
}

export interface BootstrapGrantResult extends GrantChangeResult {
  readonly accessRequestId: string;
  /** Grant bootstrap selalu memiliki client hidup (dibuat bila belum ada). */
  readonly clientId: string;
  readonly policyGeneration: number;
}

const SEPARATION_OF_DUTIES_DETAIL =
  'Pemisahan tugas: grant bootstrap tidak dapat dibuat untuk aplikasi tempat Anda menjadi anggota.';

/**
 * API-30 (R0): membuat permohonan bertipe `bootstrap` yang langsung disetujui dengan alasan
 * tertulis, lalu grant aktif, dalam satu transaksi sehingga keterlacakan grant tetap 100%
 * (SDD §5.2). Aplikasi, environment, dan metadata client dibuat bila belum ada; client
 * Keycloak sendiri di R0 disiapkan lewat impor realm (provisioning otomatis R1).
 */
export async function createBootstrapGrant(
  db: PrismaClient,
  params: BootstrapGrantParams,
): Promise<BootstrapGrantResult> {
  const { request, actor } = params;
  const now = params.now ?? new Date();
  const validFrom = request.valid_from ? new Date(request.valid_from) : now;
  const validUntil = new Date(request.valid_until);
  const ownerEmail = request.application.owner_email.toLowerCase();

  try {
    return await db.$transaction(
      async (tx) => {
        const actorUser = await tx.user.findUnique({
          where: { id: actor.userId },
          select: { email: true },
        });
        if (!actorUser) throw new ApiProblem('FORBIDDEN');
        if (actorUser.email === ownerEmail)
          throw new ApiProblem('FORBIDDEN', { detail: SEPARATION_OF_DUTIES_DETAIL });

        const organization = await tx.organization.findUnique({
          where: { code: request.application.organization_code },
          select: { id: true, status: true },
        });
        if (!organization || organization.status !== 'active') {
          throw invalidBody(
            'application.organization_code',
            'unit organisasi tidak dikenal atau tidak aktif.',
          );
        }
        const catalog = await resolveCatalog(tx, request);
        const policyVersion = await activePolicyVersion(tx, now);
        const auditBase = {
          actorType: 'user' as const,
          actorId: actor.userId,
          outcome: 'success' as const,
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
          ...(actor.sourceIp ? { sourceIp: actor.sourceIp } : {}),
          occurredAt: now,
        };

        let owner = await tx.user.findUnique({
          where: { email: ownerEmail },
          select: { id: true, status: true },
        });
        if (owner && owner.status !== 'active') {
          throw invalidBody('application.owner_email', 'pemilik aplikasi berstatus nonaktif.');
        }
        if (!owner) {
          owner = await tx.user.create({
            data: {
              id: newId(),
              email: ownerEmail,
              displayName: ownerEmail,
              organizationId: organization.id,
            },
            select: { id: true, status: true },
          });
          await writeAudit(tx, {
            ...auditBase,
            action: 'user.created',
            targetType: 'user',
            targetId: owner.id,
            metadata: {
              via: 'bootstrap_grant',
              organization_code: request.application.organization_code,
            },
          });
        }

        let application = await tx.application.findUnique({
          where: { slug: request.application.slug },
          select: { id: true, organizationId: true, ownerUserId: true, status: true },
        });
        if (application) {
          if (
            application.organizationId !== organization.id ||
            application.ownerUserId !== owner.id
          ) {
            throw new ApiProblem('CONFLICT', {
              detail: 'Slug aplikasi sudah dipakai dengan unit atau pemilik berbeda.',
            });
          }
          if (application.status !== 'active') {
            throw new ApiProblem('CONFLICT', { detail: 'Aplikasi tidak berstatus aktif.' });
          }
          if (await isActiveApplicationMember(tx, application.id, actor.userId)) {
            throw new ApiProblem('FORBIDDEN', { detail: SEPARATION_OF_DUTIES_DETAIL });
          }
        } else {
          application = await tx.application.create({
            data: {
              id: newId(),
              organizationId: organization.id,
              slug: request.application.slug,
              name: request.application.name,
              purpose: request.application.purpose,
              ownerUserId: owner.id,
              memberships: { create: { userId: owner.id, appRole: 'owner' } },
            },
            select: { id: true, organizationId: true, ownerUserId: true, status: true },
          });
          await writeAudit(tx, {
            ...auditBase,
            action: 'application.created',
            targetType: 'application',
            targetId: application.id,
            metadata: {
              via: 'bootstrap_grant',
              slug: request.application.slug,
              organization_code: request.application.organization_code,
            },
          });
        }

        const appEnvironment = await tx.appEnvironment.upsert({
          where: {
            applicationId_environment: {
              applicationId: application.id,
              environment: request.environment,
            },
          },
          create: { id: newId(), applicationId: application.id, environment: request.environment },
          update: {},
          select: { id: true, status: true },
        });
        if (appEnvironment.status !== 'active') {
          throw new ApiProblem('CONFLICT', {
            detail: 'Environment aplikasi tidak berstatus aktif.',
          });
        }

        const liveClient = await tx.oAuthClient.findFirst({
          where: { appEnvironmentId: appEnvironment.id, status: { not: 'revoked' } },
          select: { id: true },
        });
        if (!liveClient) {
          const client = await tx.oAuthClient.create({
            data: {
              id: newId(),
              appEnvironmentId: appEnvironment.id,
              keycloakClientId: keycloakClientIdFor(request.application.slug, request.environment),
            },
            select: { id: true, keycloakClientId: true },
          });
          await writeAudit(tx, {
            ...auditBase,
            action: 'credential.registered',
            targetType: 'oauth_client',
            targetId: client.id,
            metadata: { client_id: client.keycloakClientId, environment: request.environment },
          });
        }

        const existingActive = await tx.accessGrant.findFirst({
          where: {
            appEnvironmentId: appEnvironment.id,
            productId: catalog.productId,
            status: 'active',
          },
          select: { id: true },
        });
        if (existingActive) {
          throw new ApiProblem('CONFLICT', {
            detail: 'Aplikasi sudah memiliki grant aktif untuk produk dan environment ini.',
          });
        }

        const accessRequestId = newId();
        const itemId = newId();
        const allFieldIds = catalog.resources.flatMap((resource) => resource.fieldIds);
        const allConstraints = catalog.resources.flatMap((resource) => resource.constraints);
        await tx.accessRequest.create({
          data: {
            id: accessRequestId,
            applicationId: application.id,
            appEnvironmentId: appEnvironment.id,
            requestType: 'bootstrap',
            status: 'approved',
            purpose: request.application.purpose,
            requestedUntil: validUntil,
            submittedBy: actor.userId,
            submittedAt: now,
            items: {
              create: {
                id: itemId,
                productId: catalog.productId,
                scopes: { create: catalog.scopes.map((scope) => ({ scopeId: scope.id })) },
                fields: { create: allFieldIds.map((fieldId) => ({ fieldId })) },
                constraints: {
                  create: allConstraints.map((constraint) => ({
                    id: newId(),
                    attributeId: constraint.attributeId,
                    operator: constraint.operator,
                    operand: constraint.operand,
                  })),
                },
              },
            },
            approvalSteps: {
              create: {
                id: newId(),
                reviewRound: 1,
                stepType: 'bootstrap',
                decision: 'approved',
                decidedBy: actor.userId,
                decidedAt: now,
                policyVersionId: policyVersion.id,
                comment: request.reason,
              },
            },
          },
        });

        const grantId = newId();
        await tx.accessGrant.create({
          data: {
            id: grantId,
            accessRequestId,
            applicationId: application.id,
            appEnvironmentId: appEnvironment.id,
            productId: catalog.productId,
            status: 'active',
            validFrom,
            validUntil,
            policyVersionId: policyVersion.id,
            statusChangedBy: actor.userId,
            statusChangedAt: now,
            scopes: { create: catalog.scopes.map((scope) => ({ scopeId: scope.id })) },
            fields: { create: allFieldIds.map((fieldId) => ({ fieldId })) },
            constraints: {
              create: allConstraints.map((constraint) => ({
                id: newId(),
                attributeId: constraint.attributeId,
                operator: constraint.operator,
                operand: constraint.operand,
              })),
            },
          },
        });

        const client = await bumpClientGeneration(tx, appEnvironment.id);
        // Client hidup dipastikan ada di atas dalam transaksi yang sama; ketiadaannya berarti data rusak.
        if (!client)
          throw new Error('Client hidup environment tidak ditemukan setelah dipastikan ada.');
        await writeAudit(tx, {
          ...auditBase,
          action: 'grant.created',
          targetType: 'grant',
          targetId: grantId,
          reason: request.reason,
          metadata: {
            bootstrap: true,
            access_request_id: accessRequestId,
            application_id: application.id,
            environment: request.environment,
            product: catalog.productCode,
            scopes: catalog.scopes.map((scope) => scope.code),
            resources: catalog.resources.map((resource) => resource.code),
            policy_version: policyVersion.code,
            client_id: client.clientId,
            policy_generation: client.generation,
          },
        });
        await enqueueOutbox(tx, {
          aggregateType: 'grant',
          aggregateId: grantId,
          eventType: 'grant.created',
          payload: {
            grant_id: grantId,
            application_id: application.id,
            app_environment_id: appEnvironment.id,
            product: catalog.productCode,
            status: 'active',
            client_id: client.clientId,
            policy_generation: client.generation,
          },
          occurredAt: now,
        });

        const grant = await tx.accessGrant.findUniqueOrThrow({
          where: { id: grantId },
          include: grantSummaryInclude,
        });
        return {
          grant: toGrantSummary(grant),
          accessRequestId,
          clientId: client.clientId,
          policyGeneration: client.generation,
        };
      },
      { timeout: 15_000 },
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiProblem('CONFLICT', {
        detail: 'Data bentrok dengan grant, aplikasi, atau client yang sudah ada.',
        cause: error,
      });
    }
    throw error;
  }
}
