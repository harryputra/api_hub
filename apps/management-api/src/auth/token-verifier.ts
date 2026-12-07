import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { VerifiedClaims } from './principal.js';

/** Hanya algoritma asimetris; `none` dan HMAC selalu ditolak. */
export const ALLOWED_ALGORITHMS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
] as const;

/** Toleransi jam SDD §9.5. */
export const CLOCK_TOLERANCE_SECONDS = 30;

export interface TokenVerifierOptions {
  readonly issuer: string;
  readonly audience: string;
  readonly jwksUrl: string;
}

/**
 * `invalid`: token ditolak (401). `no_matching_key`: `kid` tidak ada di JWKS (401, dihitung untuk
 * memantau rotasi kunci). `jwks_unavailable`: penyedia identitas tidak terjangkau (503).
 */
export type TokenFailure = 'invalid' | 'no_matching_key' | 'jwks_unavailable';

export class TokenVerificationError extends Error {
  constructor(
    readonly failure: TokenFailure,
    options?: { cause?: unknown },
  ) {
    super(`Verifikasi token gagal: ${failure}`, options);
    this.name = 'TokenVerificationError';
  }
}

function stringClaim(payload: JWTPayload, name: string, maxLength: number): string | null {
  const value = payload[name];
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength ? value : null;
}

/**
 * Verifikasi Bearer Management API (SDD §8.1): tanda tangan lewat JWKS realm `apihub-portal`,
 * `iss` persis, `aud` memuat `api-hub-management`, `exp`, dan klaim `typ` = `Bearer` (token ID
 * Keycloak bertipe `ID` ditolak). Token realm `apihub-clients` gagal karena issuer berbeda (NT-06).
 */
export class TokenVerifier {
  private readonly keys: JWTVerifyGetKey;

  constructor(
    private readonly options: TokenVerifierOptions,
    keys?: JWTVerifyGetKey,
  ) {
    this.keys =
      keys ??
      createRemoteJWKSet(new URL(options.jwksUrl), {
        timeoutDuration: 5_000,
        cooldownDuration: 30_000,
        cacheMaxAge: 600_000,
      });
  }

  async verify(token: string): Promise<VerifiedClaims> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.keys, {
        issuer: this.options.issuer,
        audience: this.options.audience,
        algorithms: [...ALLOWED_ALGORITHMS],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['exp', 'iat', 'sub'],
      }));
    } catch (error) {
      if (error instanceof errors.JWKSNoMatchingKey)
        throw new TokenVerificationError('no_matching_key', { cause: error });
      if (error instanceof errors.JWKSTimeout || error instanceof errors.JWKSInvalid) {
        throw new TokenVerificationError('jwks_unavailable', { cause: error });
      }
      if (error instanceof errors.JOSEError)
        throw new TokenVerificationError('invalid', { cause: error });
      // Galat di luar jose berasal dari pengambilan JWKS (jaringan), bukan dari token.
      throw new TokenVerificationError('jwks_unavailable', { cause: error });
    }
    const subject = stringClaim(payload, 'sub', 255);
    if (payload['typ'] !== 'Bearer' || !subject) throw new TokenVerificationError('invalid');
    const email = stringClaim(payload, 'email', 255);
    return {
      subject,
      authorizedParty: stringClaim(payload, 'azp', 255),
      email: email ? email.toLowerCase() : null,
      emailVerified: payload['email_verified'] === true,
      name: stringClaim(payload, 'name', 160),
    };
  }
}
