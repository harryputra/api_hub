import type { ProductEnvironment } from '@apihub/contracts';
import type { ClientPolicy, GrantPolicy, ResourcePolicy } from './schema.js';

export interface EndpointRequirement {
  readonly product: string;
  readonly resource: string;
  readonly requiredScopes: readonly string[];
}

export interface AccessRequest {
  readonly policy: ClientPolicy;
  /** Klaim `azp` token yang sudah diverifikasi. */
  readonly azp: string;
  readonly tokenScopes: ReadonlySet<string>;
  /** Environment produk tempat Data Service ini berjalan. */
  readonly environment: ProductEnvironment;
  readonly endpoint: EndpointRequirement;
  readonly now: Date;
}

export type AccessDenialCode =
  | 'INVALID_TOKEN'
  | 'CLIENT_DISABLED'
  | 'ENVIRONMENT_MISMATCH'
  | 'INSUFFICIENT_SCOPE'
  | 'NO_ACTIVE_GRANT'
  | 'GRANT_INACTIVE';

/** Alasan internal untuk log dan metrik; tidak pernah dikirim ke client. */
export type AccessDenialReason =
  | 'azp_mismatch'
  | 'client_disabled'
  | 'environment_mismatch'
  | 'token_scope_missing'
  | 'no_grant'
  | 'grant_suspended'
  | 'grant_expired'
  | 'grant_not_yet_valid'
  | 'grant_scope_missing'
  | 'resource_not_granted';

export type AccessDecision =
  | { readonly allowed: true; readonly grant: GrantPolicy; readonly resource: ResourcePolicy }
  | {
      readonly allowed: false;
      readonly code: AccessDenialCode;
      readonly reason: AccessDenialReason;
    };

function deny(code: AccessDenialCode, reason: AccessDenialReason): AccessDecision {
  return { allowed: false, code, reason };
}

function inactiveReason(grant: GrantPolicy, now: number): AccessDenialReason {
  if (grant.status === 'suspended') return 'grant_suspended';
  if (Date.parse(grant.valid_from) > now) return 'grant_not_yet_valid';
  return 'grant_expired';
}

/**
 * Token memuat semua scope wajib endpoint. Data Service memeriksanya sebelum membaca kebijakan agar
 * urutan penolakan sama dengan gateway (scope per rute), lalu sekali lagi di `evaluateAccess`.
 */
export function hasRequiredScopes(
  requiredScopes: readonly string[],
  tokenScopes: ReadonlySet<string>,
): boolean {
  return requiredScopes.every((scope) => tokenScopes.has(scope));
}

/**
 * Keputusan akses Data Service (SDD §5.1 modul `access`): status client, environment, scope token,
 * grant aktif dalam masa berlaku yang memuat scope endpoint, dan entitlement resource.
 * Fungsi murni: tidak membaca jam sistem maupun I/O.
 */
export function evaluateAccess(request: AccessRequest): AccessDecision {
  const { policy, endpoint } = request;
  if (policy.client_id !== request.azp) return deny('INVALID_TOKEN', 'azp_mismatch');
  if (policy.client_status !== 'active' && policy.client_status !== 'rotating') {
    return deny('CLIENT_DISABLED', 'client_disabled');
  }
  if (policy.environment !== request.environment) {
    return deny('ENVIRONMENT_MISMATCH', 'environment_mismatch');
  }
  if (!hasRequiredScopes(endpoint.requiredScopes, request.tokenScopes)) {
    return deny('INSUFFICIENT_SCOPE', 'token_scope_missing');
  }

  const grants = policy.grants.filter((grant) => grant.product === endpoint.product);
  if (grants.length === 0) return deny('NO_ACTIVE_GRANT', 'no_grant');

  const now = request.now.getTime();
  const usable = grants.filter(
    (grant) =>
      grant.status === 'active' &&
      Date.parse(grant.valid_from) <= now &&
      now < Date.parse(grant.valid_until),
  );
  const first = grants[0];
  if (usable.length === 0 && first) return deny('GRANT_INACTIVE', inactiveReason(first, now));

  const grant = usable.find((candidate) =>
    endpoint.requiredScopes.every((scope) => candidate.scopes.includes(scope)),
  );
  if (!grant) return deny('INSUFFICIENT_SCOPE', 'grant_scope_missing');

  const resource = grant.resources[endpoint.resource];
  if (!resource) return deny('NO_ACTIVE_GRANT', 'resource_not_granted');

  return { allowed: true, grant, resource };
}

/** Mengurai klaim `scope` OAuth (dipisah spasi) menjadi himpunan. */
export function parseScopeClaim(scope: unknown): ReadonlySet<string> {
  if (typeof scope !== 'string') return new Set();
  return new Set(scope.split(' ').filter((item) => item.length > 0));
}
