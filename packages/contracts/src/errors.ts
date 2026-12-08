/**
 * Katalog kode galat API HUB (SDD §7.3). Data plane dan Management API memakai katalog yang
 * sama agar konsumen cukup mengenal satu daftar `code`.
 */
export interface ErrorDefinition {
  readonly status: number;
  readonly title: string;
  /** Segmen terakhir URL `type` Problem Details. */
  readonly slug: string;
  /** `detail` bawaan, berbahasa Indonesia. */
  readonly detail: string;
}

export const ERROR_CATALOG = {
  INVALID_PARAMETER: {
    status: 400,
    title: 'Invalid parameter',
    slug: 'invalid-parameter',
    detail: 'Parameter request tidak valid.',
  },
  UNKNOWN_PARAMETER: {
    status: 400,
    title: 'Unknown parameter',
    slug: 'unknown-parameter',
    detail: 'Request memuat parameter yang tidak dikenal.',
  },
  INVALID_CURSOR: {
    status: 400,
    title: 'Invalid cursor',
    slug: 'invalid-cursor',
    detail: 'Kursor tidak valid atau telah diubah.',
  },
  INVALID_BODY: {
    status: 400,
    title: 'Invalid body',
    slug: 'invalid-body',
    detail: 'Body request tidak valid.',
  },
  INVALID_TOKEN: {
    status: 401,
    title: 'Invalid token',
    slug: 'invalid-token',
    detail: 'Token tidak ada, rusak, kedaluwarsa, atau tidak berlaku untuk API ini.',
  },
  INSUFFICIENT_SCOPE: {
    status: 403,
    title: 'Insufficient scope',
    slug: 'insufficient-scope',
    detail: 'Token tidak memuat scope yang diwajibkan endpoint ini.',
  },
  NO_ACTIVE_GRANT: {
    status: 403,
    title: 'No active grant',
    slug: 'no-active-grant',
    detail: 'Aplikasi tidak memiliki grant aktif untuk API ini.',
  },
  GRANT_INACTIVE: {
    status: 403,
    title: 'Grant inactive',
    slug: 'grant-inactive',
    detail: 'Grant aplikasi untuk API ini sedang ditangguhkan, dicabut, atau kedaluwarsa.',
  },
  CLIENT_DISABLED: {
    status: 403,
    title: 'Client disabled',
    slug: 'client-disabled',
    detail: 'Credential aplikasi sedang dinonaktifkan.',
  },
  ENVIRONMENT_MISMATCH: {
    status: 403,
    title: 'Environment mismatch',
    slug: 'environment-mismatch',
    detail: 'Credential tidak berlaku untuk environment ini.',
  },
  FIELD_NOT_ENTITLED: {
    status: 403,
    title: 'Field not entitled',
    slug: 'field-not-entitled',
    detail: 'Parameter fields meminta field di luar hak akses grant.',
  },
  FORBIDDEN: {
    status: 403,
    title: 'Forbidden',
    slug: 'forbidden',
    detail: 'Anda tidak berwenang melakukan tindakan ini.',
  },
  NOT_FOUND: {
    status: 404,
    title: 'Not found',
    slug: 'not-found',
    detail: 'Data tidak ditemukan.',
  },
  CONFLICT: {
    status: 409,
    title: 'Conflict',
    slug: 'conflict',
    detail: 'Data telah berubah atau bentrok dengan data lain; muat ulang lalu coba lagi.',
  },
  INVALID_TRANSITION: {
    status: 409,
    title: 'Invalid transition',
    slug: 'invalid-transition',
    detail: 'Perubahan status tidak diizinkan dari status saat ini.',
  },
  RATE_LIMITED: {
    status: 429,
    title: 'Rate limited',
    slug: 'rate-limited',
    detail: 'Batas request per menit terlampaui.',
  },
  QUOTA_EXCEEDED: {
    status: 429,
    title: 'Quota exceeded',
    slug: 'quota-exceeded',
    detail: 'Kuota request harian terlampaui.',
  },
  INTERNAL_ERROR: {
    status: 500,
    title: 'Internal error',
    slug: 'internal-error',
    detail: 'Terjadi galat tak terduga. Laporkan request_id kepada pengelola API HUB.',
  },
  UPSTREAM_ERROR: {
    status: 502,
    title: 'Upstream error',
    slug: 'upstream-error',
    detail: 'Sistem sumber mengembalikan galat atau data rusak.',
  },
  UPSTREAM_UNAVAILABLE: {
    status: 503,
    title: 'Upstream unavailable',
    slug: 'upstream-unavailable',
    detail: 'Sistem sumber sedang tidak tersedia.',
  },
  POLICY_UNAVAILABLE: {
    status: 503,
    title: 'Policy unavailable',
    slug: 'policy-unavailable',
    detail: 'Kebijakan akses tidak dapat dipastikan saat ini.',
  },
  UPSTREAM_TIMEOUT: {
    status: 504,
    title: 'Upstream timeout',
    slug: 'upstream-timeout',
    detail: 'Sistem sumber melewati batas waktu.',
  },
} as const satisfies Record<string, ErrorDefinition>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export function isErrorCode(value: string): value is ErrorCode {
  return Object.prototype.hasOwnProperty.call(ERROR_CATALOG, value);
}
