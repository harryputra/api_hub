import { createLocalJWKSet, errors, type JSONWebKeySet, type JWTVerifyGetKey } from 'jose';

/** Umur set kunci sebelum diperbarui di latar (SDD §5.1). */
export const JWKS_MAX_AGE_MS = 600_000;

/**
 * Jeda minimum antara dua pengambilan yang dipicu request, dihitung dari awal pengambilan
 * sebelumnya, baik yang berhasil maupun yang gagal (SDD §5.1, §9.4).
 */
export const JWKS_COOLDOWN_MS = 30_000;

export type JwksRefreshOutcome = 'success' | 'failure';

export interface JwksKeySourceOptions {
  /** Batas waktu satu pengambilan JWKS, termasuk membaca body. */
  readonly timeoutMs: number;
  readonly maxAgeMs?: number;
  readonly cooldownMs?: number;
  /** Dipanggil sekali untuk setiap pengambilan yang selesai (metrik `apihub_jwks_refresh_total`, log). */
  readonly onRefresh?: (outcome: JwksRefreshOutcome, error?: JwksUnavailableError) => void;
  /** Jam monoton dalam milidetik; uji menyuntikkan jam buatan. */
  readonly now?: () => number;
}

export interface JwksKeySource {
  /** Argumen kunci untuk `jwtVerify`. */
  readonly getKey: JWTVerifyGetKey;
  /** `true` sejak set kunci pertama termuat, termasuk saat set itu sudah basi (dipakai health). */
  isLoaded(): boolean;
  /** Mengambil JWKS sekarang tanpa menunggu jeda; gagal dengan `JwksUnavailableError`. */
  refresh(): Promise<void>;
}

/** Pesan galat untuk log; undici menaruh alasan jaringan (ECONNREFUSED, ENOTFOUND) di `cause`. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

/** JWKS tidak dapat diambil. Penyebab asli (jaringan, timeout, status HTTP, JWKS rusak) ada di `cause`. */
export class JwksUnavailableError extends Error {
  constructor(cause: unknown) {
    super(`JWKS tidak dapat diambil: ${describeError(cause)}`, { cause });
    this.name = 'JwksUnavailableError';
  }
}

type LocalKeys = ReturnType<typeof createLocalJWKSet>;

interface LoadedKeys {
  readonly getKey: LocalKeys;
  readonly loadedAt: number;
}

async function fetchJwks(url: URL, timeoutMs: number): Promise<LocalKeys> {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status !== 200) {
    // Body tidak dipakai; dibatalkan agar koneksi segera dilepas.
    await response.body?.cancel();
    throw new Error(`JWKS menjawab HTTP ${response.status}`);
  }
  // createLocalJWKSet memvalidasi bentuk JWKS dan melempar JWKSInvalid bila rusak.
  return createLocalJWKSet((await response.json()) as JSONWebKeySet);
}

/**
 * Sumber kunci verifikasi token dari JWKS Keycloak (SDD §5.1, temuan T-1 PoC ADR-001).
 *
 * - Belum ada set kunci: verifikasi menunggu pengambilan dan gagal tertutup bila pengambilan gagal.
 * - Set berumur ≥ `maxAgeMs` tetap dipakai selama pembaruan berjalan di latar, dan tetap dipakai
 *   bila pembaruan gagal (*stale-if-error*) sampai pengambilan berikutnya berhasil.
 * - `kid` yang tidak ada di set memicu pengambilan ulang; bila kuncinya tetap tidak ada atau
 *   pengambilan gagal, galat `JWKSNoMatchingKey` diteruskan.
 * - Pengambilan yang dipicu request paling cepat sekali per `cooldownMs`, dan pengambilan yang
 *   bersamaan digabung, sehingga Keycloak yang mati atau `kid` acak tidak memicu badai request.
 */
export function createJwksKeySource(jwksUrl: string, options: JwksKeySourceOptions): JwksKeySource {
  const url = new URL(jwksUrl);
  const now = options.now ?? (() => performance.now());
  const maxAgeMs = options.maxAgeMs ?? JWKS_MAX_AGE_MS;
  const cooldownMs = options.cooldownMs ?? JWKS_COOLDOWN_MS;
  let current: LoadedKeys | undefined;
  let pending: Promise<LoadedKeys> | undefined;
  let lastAttemptAt = Number.NEGATIVE_INFINITY;
  let lastError: unknown;

  async function fetchKeys(): Promise<LoadedKeys> {
    lastAttemptAt = now();
    let loaded: LoadedKeys;
    try {
      loaded = { getKey: await fetchJwks(url, options.timeoutMs), loadedAt: now() };
    } catch (error) {
      lastError = error;
      const failure = new JwksUnavailableError(error);
      options.onRefresh?.('failure', failure);
      throw failure;
    }
    current = loaded;
    options.onRefresh?.('success');
    return loaded;
  }

  function load(): Promise<LoadedKeys> {
    pending ??= fetchKeys().finally(() => {
      pending = undefined;
    });
    return pending;
  }

  /** Pengambilan yang sedang berjalan, atau pengambilan baru bila jeda sudah lewat. */
  function loadAfterCooldown(): Promise<LoadedKeys> | undefined {
    if (pending === undefined && now() - lastAttemptAt < cooldownMs) return undefined;
    return load();
  }

  const getKey: JWTVerifyGetKey = async (protectedHeader, token) => {
    let keys = current;
    if (keys === undefined) {
      const loading = loadAfterCooldown();
      if (loading === undefined) throw new JwksUnavailableError(lastError);
      keys = await loading;
    } else if (now() - keys.loadedAt >= maxAgeMs) {
      // Galat pembaruan di latar sudah dilaporkan lewat onRefresh; set lama tetap dipakai.
      loadAfterCooldown()?.catch(() => undefined);
    }
    try {
      return await keys.getKey(protectedHeader, token);
    } catch (error) {
      if (!(error instanceof errors.JWKSNoMatchingKey)) throw error;
      // Galat pengambilan sudah dilaporkan lewat onRefresh; yang diteruskan tetap kid tak dikenal.
      const refreshed = await loadAfterCooldown()?.catch(() => undefined);
      if (refreshed === undefined) throw error;
      return await refreshed.getKey(protectedHeader, token);
    }
  };

  return {
    getKey,
    isLoaded: () => current !== undefined,
    async refresh() {
      await load();
    },
  };
}
