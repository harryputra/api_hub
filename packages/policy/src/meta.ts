import { POLICY_TIMING } from './keys.js';

export type MetaState = 'fresh' | 'stale' | 'missing';

/**
 * Aturan basi ADR-003: `policy:meta` tidak ada atau `refreshed_at` lebih tua dari 15 menit
 * membuat Data Service menolak dengan 503 `POLICY_UNAVAILABLE`.
 */
export function evaluateMeta(
  meta: Readonly<Record<string, string>> | null,
  now: Date,
  maxAgeMs: number = POLICY_TIMING.metaMaxAgeMs,
): MetaState {
  if (!meta || Object.keys(meta).length === 0) return 'missing';
  const refreshedAt = meta['refreshed_at'];
  if (!refreshedAt) return 'missing';
  const refreshed = Date.parse(refreshedAt);
  if (Number.isNaN(refreshed)) return 'missing';
  return now.getTime() - refreshed > maxAgeMs ? 'stale' : 'fresh';
}
