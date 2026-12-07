import type { GrantAction } from '@apihub/contracts';
import { hasAnyRole, type GlobalRole, type Principal } from '../auth/principal.js';

/** Peran yang membaca semua grant (SDD §8.2 matriks: Operator, Admin, Auditor). */
const GLOBAL_GRANT_READERS: readonly GlobalRole[] = ['platform_admin', 'operator', 'auditor'];

/**
 * Peran global yang boleh melakukan aksi tanpa batas domain. Data Owner boleh ketiganya, tetapi
 * hanya untuk produk di domainnya. Operator: "U dan D hanya suspend/resume".
 */
const GLOBAL_ACTION_ROLES: Readonly<Record<GrantAction, readonly GlobalRole[]>> = {
  suspend: ['platform_admin', 'operator'],
  resume: ['platform_admin', 'operator'],
  revoke: ['platform_admin'],
};

function ownsDomain(principal: Principal, domainId: string): boolean {
  return principal.roles.has('data_owner') && principal.dataOwnerDomainIds.has(domainId);
}

export interface GrantTarget {
  readonly productDomainId: string;
}

/** Siapa boleh melihat satu grant. Yang tidak boleh melihat mendapat 404, bukan 403 (aturan 2). */
export function canReadGrant(principal: Principal, grant: GrantTarget, isMember: boolean): boolean {
  return (
    isMember ||
    hasAnyRole(principal, GLOBAL_GRANT_READERS) ||
    ownsDomain(principal, grant.productDomainId)
  );
}

export type GrantActionDecision = 'allow' | 'not_found' | 'forbidden' | 'separation_of_duties';

/**
 * Keputusan aksi grant. Pemulihan (*resume*) oleh anggota aplikasi itu sendiri ditolak walaupun
 * ia memegang peran yang berwenang (pemisahan tugas, aturan 4): menangguhkan dan mencabut akses
 * sendiri tetap diizinkan karena hanya mengurangi hak.
 */
export function decideGrantAction(
  principal: Principal,
  action: GrantAction,
  grant: GrantTarget,
  isMember: boolean,
): GrantActionDecision {
  if (!canReadGrant(principal, grant, isMember)) return 'not_found';
  const permitted =
    hasAnyRole(principal, GLOBAL_ACTION_ROLES[action]) ||
    ownsDomain(principal, grant.productDomainId);
  if (!permitted) return 'forbidden';
  if (action === 'resume' && isMember) return 'separation_of_duties';
  return 'allow';
}

export interface ApplicationTarget {
  /** Domain produk yang pernah dimohonkan atau diberikan untuk aplikasi. */
  readonly productDomainIds: readonly string[];
}

/**
 * Cakupan daftar grant satu aplikasi. `null`: aplikasi tidak terlihat (404). Tanpa
 * `productDomainIds`: semua grant. Dengan `productDomainIds`: hanya produk domain Data Owner.
 */
export function applicationGrantScope(
  principal: Principal,
  application: ApplicationTarget,
  isMember: boolean,
): { readonly productDomainIds?: readonly string[] } | null {
  if (isMember || hasAnyRole(principal, GLOBAL_GRANT_READERS)) return {};
  const domains = application.productDomainIds.filter((domainId) =>
    ownsDomain(principal, domainId),
  );
  return domains.length > 0 ? { productDomainIds: domains } : null;
}
