import { JwksUnavailableError } from '@apihub/jwks';
import { parseScopeClaim } from '@apihub/policy';
import { errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

/** Allowlist algoritma (SDD §5.1 modul auth): `none` dan HMAC selalu ditolak. */
export const ACCEPTED_ALGORITHMS = ['RS256', 'PS256', 'ES256'];
export const CLOCK_TOLERANCE_SECONDS = 30;
export const MAX_TOKEN_LIFETIME_SECONDS = 900;
const MAX_TOKEN_LENGTH = 8_192;
const BEARER_PATTERN = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

export interface VerifiedToken {
  /** Client OAuth pemanggil (klaim `azp`), dicocokkan dengan `client_id` snapshot kebijakan. */
  readonly azp: string;
  readonly scopes: ReadonlySet<string>;
  readonly expiresAt: number;
}

/** Alasan internal untuk log dan metrik; client selalu menerima 401 `INVALID_TOKEN` yang sama. */
export type TokenRejectReason =
  | 'missing'
  | 'malformed'
  | 'expired'
  | 'not_yet_valid'
  | 'claims'
  | 'signature'
  | 'algorithm'
  | 'unknown_key'
  | 'keys_unavailable'
  | 'typ'
  | 'lifetime';

export type TokenVerification =
  | { readonly ok: true; readonly token: VerifiedToken }
  | { readonly ok: false; readonly reason: TokenRejectReason };

function reasonFor(error: unknown): TokenRejectReason {
  if (error instanceof errors.JWTExpired) return 'expired';
  if (error instanceof errors.JWTClaimValidationFailed) {
    return error.claim === 'nbf' ? 'not_yet_valid' : 'claims';
  }
  if (error instanceof errors.JOSEAlgNotAllowed || error instanceof errors.JOSENotSupported) {
    return 'algorithm';
  }
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'signature';
  if (
    error instanceof errors.JWKSNoMatchingKey ||
    error instanceof errors.JWKSMultipleMatchingKeys
  ) {
    return 'unknown_key';
  }
  // Hanya terjadi bila belum ada set kunci sama sekali; set basi tetap dipakai (stale-if-error).
  if (error instanceof JwksUnavailableError) return 'keys_unavailable';
  if (error instanceof errors.JOSEError) return 'malformed';
  // Galat lain tidak berasal dari token: tetap ditolak (fail closed) dengan alasan yang sama.
  return 'keys_unavailable';
}

export class TokenVerifier {
  constructor(
    private readonly keys: JWTVerifyGetKey,
    private readonly issuer: string,
    private readonly audience: string,
  ) {}

  async verify(authorization: string | undefined): Promise<TokenVerification> {
    if (authorization === undefined || authorization.length === 0)
      return { ok: false, reason: 'missing' };
    if (authorization.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'malformed' };
    const match = BEARER_PATTERN.exec(authorization);
    const jwt = match?.[1];
    if (jwt === undefined) return { ok: false, reason: 'malformed' };

    let payload;
    try {
      ({ payload } = await jwtVerify(jwt, this.keys, {
        algorithms: ACCEPTED_ALGORITHMS,
        issuer: this.issuer,
        audience: this.audience,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        maxTokenAge: MAX_TOKEN_LIFETIME_SECONDS,
        requiredClaims: ['exp', 'iat', 'azp'],
      }));
    } catch (error) {
      return { ok: false, reason: reasonFor(error) };
    }

    // Keycloak menandai access token dengan `typ: Bearer`; ID token dan refresh token ditolak.
    if (payload['typ'] !== 'Bearer') return { ok: false, reason: 'typ' };
    const azp = payload['azp'];
    if (typeof azp !== 'string' || azp.length === 0 || azp.length > 255)
      return { ok: false, reason: 'claims' };
    const { exp, iat } = payload;
    if (exp === undefined || iat === undefined || exp - iat > MAX_TOKEN_LIFETIME_SECONDS) {
      return { ok: false, reason: 'lifetime' };
    }
    return { ok: true, token: { azp, scopes: parseScopeClaim(payload['scope']), expiresAt: exp } };
  }
}
