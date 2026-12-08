import { ERROR_CATALOG, type ErrorCode } from './errors.js';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** RFC 9457 dengan anggota tambahan `code` dan `request_id` (SDD §7.1, EV-R4). */
export interface ProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
  readonly code: ErrorCode;
  readonly request_id: string;
}

export interface ApiProblemOptions {
  /** Menggantikan `detail` bawaan katalog. Jangan memuat nilai parameter, token, atau data pribadi. */
  readonly detail?: string;
  /** Header tambahan untuk respons galat, misalnya `Retry-After`. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: unknown;
}

/** Galat yang dipetakan langsung ke Problem Details oleh filter HTTP setiap layanan. */
export class ApiProblem extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly detail: string;
  readonly headers: Readonly<Record<string, string>>;

  constructor(code: ErrorCode, options: ApiProblemOptions = {}) {
    const definition = ERROR_CATALOG[code];
    super(`${code}: ${options.detail ?? definition.detail}`, { cause: options.cause });
    this.name = 'ApiProblem';
    this.code = code;
    this.status = definition.status;
    this.detail = options.detail ?? definition.detail;
    this.headers = options.headers ?? {};
  }
}

/**
 * Membangun badan Problem Details. `typeBaseUrl` diatur lewat konfigurasi karena hostname
 * menunggu keputusan DNS (TBD-04), contoh `https://api.polman-bandung.ac.id/problems`.
 */
export function buildProblem(
  code: ErrorCode,
  requestId: string,
  typeBaseUrl: string,
  detail?: string,
): ProblemDetails {
  const definition = ERROR_CATALOG[code];
  const base = typeBaseUrl.endsWith('/') ? typeBaseUrl.slice(0, -1) : typeBaseUrl;
  return {
    type: `${base}/${definition.slug}`,
    title: definition.title,
    status: definition.status,
    detail: detail ?? definition.detail,
    code,
    request_id: requestId,
  };
}
