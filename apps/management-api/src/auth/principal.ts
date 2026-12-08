/** Peran global dari `user_roles` (SDD §8.2). Peran tidak pernah dibaca dari token atau body. */
export const GLOBAL_ROLES = [
  'platform_admin',
  'operator',
  'data_owner',
  'auditor',
  'executive_viewer',
] as const;
export type GlobalRole = (typeof GLOBAL_ROLES)[number];

export function isGlobalRole(value: string): value is GlobalRole {
  return (GLOBAL_ROLES as readonly string[]).includes(value);
}

/** Klaim token realm `apihub-portal` yang lolos verifikasi. */
export interface VerifiedClaims {
  readonly subject: string;
  /** `azp`: client yang meminta token (BFF, CLI admin, atau client E2E non-produksi). */
  readonly authorizedParty: string | null;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly name: string | null;
}

/** Pengguna terautentikasi beserta peran yang masih berlaku. */
export interface Principal {
  readonly subject: string;
  readonly userId: string;
  readonly email: string;
  readonly roles: ReadonlySet<GlobalRole>;
  /** `user_roles.scope_id` untuk peran `data_owner` yang berlaku. */
  readonly dataOwnerDomainIds: ReadonlySet<string>;
}

export function hasAnyRole(principal: Principal, roles: readonly GlobalRole[]): boolean {
  return roles.some((role) => principal.roles.has(role));
}
