import type { CliConfig } from './config.js';
import { AuthError } from './errors.js';
import {
  discover,
  pollDeviceToken,
  refreshTokens,
  revokeToken,
  startDeviceAuthorization,
  type Clock,
  type FetchLike,
  type TokenResponse,
} from './oidc.js';
import type { StoredSession, TokenStore } from './token-store.js';

/** Access token diperbarui bila sisa umurnya kurang dari ini. */
const REFRESH_MARGIN_SECONDS = 30;

export interface SessionDependencies {
  readonly http: FetchLike;
  readonly clock: Clock;
  readonly store: TokenStore;
  readonly config: CliConfig;
}

/** Petunjuk login yang ditampilkan ke operator. */
export interface DevicePrompt {
  readonly verificationUri: string;
  readonly verificationUriComplete: string | null;
  readonly userCode: string;
  readonly expiresInSeconds: number;
}

/**
 * Sesi admin R0 (SDD §8.1): login lewat Device Authorization Grant client publik
 * `apihub-admin-cli`, token disimpan lokal, diperbarui otomatis dengan refresh token.
 */
export class SessionManager {
  constructor(private readonly deps: SessionDependencies) {}

  async login(onPrompt: (prompt: DevicePrompt) => void): Promise<StoredSession> {
    const { http, config, clock } = this.deps;
    const endpoints = await discover(http, config.issuerUrl);
    const authorization = await startDeviceAuthorization(http, endpoints, config.clientId);
    onPrompt({
      verificationUri: authorization.verification_uri,
      verificationUriComplete: authorization.verification_uri_complete ?? null,
      userCode: authorization.user_code,
      expiresInSeconds: authorization.expires_in,
    });
    const tokens = await pollDeviceToken(http, endpoints, config.clientId, authorization, clock);
    const session = this.toSession(tokens, null);
    await this.deps.store.write(session);
    return session;
  }

  /** Access token yang masih berlaku; diperbarui lewat refresh token bila hampir kedaluwarsa. */
  async accessToken(): Promise<string> {
    const { config, store, http } = this.deps;
    const session = await store.read();
    if (!session) throw new AuthError('Belum login; jalankan `apihub-admin login`.');
    if (session.issuer !== config.issuerUrl || session.client_id !== config.clientId) {
      throw new AuthError(
        'Sesi tersimpan milik issuer atau client lain; jalankan `apihub-admin login`.',
      );
    }
    const now = this.nowSeconds();
    if (session.expires_at - REFRESH_MARGIN_SECONDS > now) return session.access_token;
    if (
      !session.refresh_token ||
      (session.refresh_expires_at !== null && session.refresh_expires_at <= now)
    ) {
      throw new AuthError('Sesi berakhir; jalankan `apihub-admin login`.');
    }
    const endpoints = await discover(http, config.issuerUrl);
    const tokens = await refreshTokens(http, endpoints, config.clientId, session.refresh_token);
    const refreshed = this.toSession(tokens, session);
    await store.write(refreshed);
    return refreshed.access_token;
  }

  async current(): Promise<StoredSession | null> {
    return this.deps.store.read();
  }

  /** Mencabut refresh token bila didukung, lalu menghapus berkas sesi apa pun hasilnya. */
  async logout(): Promise<{
    readonly hadSession: boolean;
    readonly revoked: boolean;
    readonly revokeError: string | null;
  }> {
    const { store, http, config } = this.deps;
    const session = await store.read();
    let revoked = false;
    let revokeError: string | null = null;
    if (session?.refresh_token) {
      try {
        const endpoints = await discover(http, config.issuerUrl);
        revoked = await revokeToken(http, endpoints, config.clientId, session.refresh_token);
      } catch (error) {
        revokeError = error instanceof Error ? error.message : String(error);
      }
    }
    await store.remove();
    return { hadSession: session !== null, revoked, revokeError };
  }

  private nowSeconds(): number {
    return Math.floor(this.deps.clock.now() / 1000);
  }

  private toSession(tokens: TokenResponse, previous: StoredSession | null): StoredSession {
    const now = this.nowSeconds();
    const refreshToken = tokens.refresh_token ?? previous?.refresh_token ?? null;
    // Keycloak memberi refresh_expires_in 0 untuk token tanpa batas umur sesi.
    const refreshExpiresAt = tokens.refresh_token
      ? tokens.refresh_expires_in
        ? now + tokens.refresh_expires_in
        : null
      : (previous?.refresh_expires_at ?? null);
    return {
      issuer: this.deps.config.issuerUrl,
      client_id: this.deps.config.clientId,
      access_token: tokens.access_token,
      refresh_token: refreshToken,
      expires_at: now + tokens.expires_in,
      refresh_expires_at: refreshExpiresAt,
    };
  }
}
