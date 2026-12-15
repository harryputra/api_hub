import type { SqlStatement } from './builder.js';
import type { ColumnInfo } from './columns.js';
import type { SqlDialect } from './dialect.js';

/**
 * Golongan kegagalan sumber SQL:
 * - `timeout`: batas waktu sisi server atau klien terlampaui (504);
 * - `unavailable`: sumber tidak terjangkau, kredensial ditolak, koneksi penuh (503);
 * - `schema`: kolom, relasi, atau hak akses tidak sesuai deskriptor (502, picu introspeksi ulang);
 * - `error`: galat lain dari sumber (502).
 */
export type SqlFailureKind = 'timeout' | 'unavailable' | 'schema' | 'error';

export class SqlSourceError extends Error {
  constructor(
    readonly kind: SqlFailureKind,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'SqlSourceError';
  }
}

export interface SqlCredentials {
  readonly user: string;
  readonly password: string;
}

/** Alamat pengganti host/port koneksi; hanya untuk uji integrasi dari host ke sumber di Docker. */
export interface SqlEndpoint {
  readonly host: string;
  readonly port: number;
}

/** Satu pool koneksi ke satu sumber SQL, dipakai bersama semua resource pada koneksi itu. */
export interface SqlDriver {
  readonly dialect: SqlDialect;
  /** Zona waktu teks tanggal-waktu tanpa zona di sumber. */
  readonly timeZone: string;
  /** Kapasitas pool; bulkhead mesin memakai angka yang sama. */
  readonly poolSize: number;
  /** SELECT berparameter dengan batas waktu sisi server `timeoutMs`. */
  select(statement: SqlStatement, timeoutMs: number): Promise<readonly Record<string, unknown>[]>;
  /** Kolom relasi menurut katalog sumber, terbatas pada yang terlihat user runtime. */
  columns(schema: string | undefined, relation: string): Promise<ReadonlyMap<string, ColumnInfo>>;
  close(): Promise<void>;
}

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
]);

export function isNetworkError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && NETWORK_CODES.has(code);
}
