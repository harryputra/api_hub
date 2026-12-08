/**
 * Struktur data Redis (SDD §6.5). Versi ada di nama kunci agar kontrak dapat berevolusi paralel
 * (SDD §13.3).
 */
export const POLICY_META_KEY = 'apihub:policy:v1:meta';
export const POLICY_DENYLIST_KEY = 'apihub:policy:v1:denylist';
export const POLICY_INVALIDATE_CHANNEL = 'apihub:policy:v1:invalidate';
/** Pesan invalidasi khusus: kosongkan seluruh L1 dan segarkan daftar tolak. */
export const INVALIDATE_ALL = '*';
export const SECURITY_STREAM = 'apihub:security:v1';
export const SECURITY_STREAM_MAXLEN = 10_000;

export function policyKey(clientId: string): string {
  return `apihub:policy:v1:client:${clientId}`;
}

export function rateMinuteKey(clientId: string, minuteEpoch: number): string {
  return `apihub:rl:${clientId}:m:${minuteEpoch}`;
}

export function rateDayKey(clientId: string, yyyymmdd: string): string {
  return `apihub:rl:${clientId}:d:${yyyymmdd}`;
}

/** Waktu ADR-003. */
export const POLICY_TIMING = {
  /** Umur normal entri L1 Data Service. */
  l1TtlMs: 10_000,
  /** Batas atas pemakaian L1 saat Redis tidak terjangkau; setelahnya 503. */
  l1MaxStaleMs: 30_000,
  /** `policy:meta` lebih tua dari ini berarti kebijakan basi: 503. */
  metaMaxAgeMs: 15 * 60_000,
  /** Daftar tolak darurat dan meta disegarkan dengan selang ini. */
  denylistRefreshMs: 5_000,
  heartbeatIntervalMs: 60_000,
  rateMinuteTtlSeconds: 120,
  rateDayTtlSeconds: 48 * 3600,
} as const;
