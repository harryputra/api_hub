import { writeAudit, type PrismaClient } from '@apihub/db';
import { Inject, Injectable } from '@nestjs/common';
import { PRISMA } from '../tokens.js';
import { isGlobalRole, type GlobalRole, type Principal, type VerifiedClaims } from './principal.js';

const LAST_LOGIN_REFRESH_MS = 15 * 60_000;
const MAX_SUBJECT_LENGTH = 64;

export type IdentityResolution =
  | { readonly status: 'active'; readonly principal: Principal }
  | { readonly status: 'unregistered' }
  | { readonly status: 'disabled' };

export interface RequestMeta {
  readonly requestId?: string;
  readonly sourceIp?: string;
}

/**
 * Sinkron pengguna (SDD §5.2 modul identity): pengguna dicari lewat `sub`; bila belum terikat,
 * lewat surel yang sudah diverifikasi Keycloak lalu `sub` diikat. Peran dibaca dari `user_roles`
 * yang masih berlaku, tidak pernah dari token.
 */
@Injectable()
export class IdentityService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async resolve(
    claims: VerifiedClaims,
    meta: RequestMeta = {},
    now: Date = new Date(),
  ): Promise<IdentityResolution> {
    if (claims.subject.length > MAX_SUBJECT_LENGTH) return { status: 'unregistered' };
    let user = await this.prisma.user.findUnique({
      where: { keycloakSub: claims.subject },
      select: { id: true, email: true, status: true, lastLoginAt: true },
    });
    if (!user && claims.email && claims.emailVerified) {
      user = await this.linkByVerifiedEmail(claims.subject, claims.email, meta, now);
    }
    if (!user) return { status: 'unregistered' };
    if (user.status !== 'active') return { status: 'disabled' };

    if (!user.lastLoginAt || now.getTime() - user.lastLoginAt.getTime() > LAST_LOGIN_REFRESH_MS) {
      await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
    }

    const roles = await this.prisma.userRole.findMany({
      where: {
        userId: user.id,
        validFrom: { lte: now },
        OR: [{ validUntil: null }, { validUntil: { gt: now } }],
      },
      select: { role: true, scopeType: true, scopeId: true },
    });
    const globalRoles = new Set<GlobalRole>();
    const dataOwnerDomainIds = new Set<string>();
    for (const role of roles) {
      if (!isGlobalRole(role.role)) continue;
      if (role.role === 'data_owner') {
        if (role.scopeType === 'domain' && role.scopeId) {
          globalRoles.add('data_owner');
          dataOwnerDomainIds.add(role.scopeId);
        }
        continue;
      }
      globalRoles.add(role.role);
    }
    return {
      status: 'active',
      principal: {
        subject: claims.subject,
        userId: user.id,
        email: user.email,
        roles: globalRoles,
        dataOwnerDomainIds,
      },
    };
  }

  /** Ikatan hanya untuk pengguna yang belum punya `sub`; dua request bersamaan tidak saling menimpa. */
  private async linkByVerifiedEmail(subject: string, email: string, meta: RequestMeta, now: Date) {
    return this.prisma.$transaction(async (tx) => {
      const candidate = await tx.user.findUnique({
        where: { email },
        select: { id: true, email: true, status: true, lastLoginAt: true, keycloakSub: true },
      });
      if (!candidate || candidate.keycloakSub !== null) return null;
      const linked = await tx.user.updateMany({
        where: { id: candidate.id, keycloakSub: null },
        data: { keycloakSub: subject, lastLoginAt: now },
      });
      if (linked.count !== 1) return null;
      await writeAudit(tx, {
        actorType: 'user',
        actorId: candidate.id,
        action: 'user.identity_linked',
        targetType: 'user',
        targetId: candidate.id,
        outcome: 'success',
        ...(meta.requestId ? { requestId: meta.requestId } : {}),
        ...(meta.sourceIp ? { sourceIp: meta.sourceIp } : {}),
        occurredAt: now,
      });
      return {
        id: candidate.id,
        email: candidate.email,
        status: candidate.status,
        lastLoginAt: now,
      };
    });
  }
}
