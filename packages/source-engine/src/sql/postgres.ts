import type { SqlConnectionDescriptor } from '@apihub/source-descriptor';
import pg from 'pg';
import type { SqlStatement } from './builder.js';
import { postgresColumnKind, type ColumnInfo } from './columns.js';
import { assertTimeoutMs, POSTGRES_DIALECT } from './dialect.js';
import {
  isNetworkError,
  SqlSourceError,
  type SqlCredentials,
  type SqlDriver,
  type SqlEndpoint,
} from './driver.js';

/**
 * OID tipe yang dibiarkan sebagai teks mentah: tanggal dan waktu (parser bawaan memakai zona
 * proses Node), int8 dan numeric (presisi). Mesin mengonversinya sendiri menurut deskriptor.
 */
const RAW_TEXT_OIDS: ReadonlySet<number> = new Set([20, 1082, 1114, 1184, 1700]);
const rawText = (value: string): string => value;

const typeParsers = {
  getTypeParser(oid: number, format?: 'text' | 'binary') {
    if (RAW_TEXT_OIDS.has(oid)) return rawText;
    return format === 'binary'
      ? pg.types.getTypeParser(oid, 'binary')
      : pg.types.getTypeParser(oid, 'text');
  },
};

/** SQLSTATE yang menandakan kolom, relasi, tipe, atau hak akses tidak sesuai deskriptor. */
const SCHEMA_STATES = new Set(['42703', '42P01', '42883', '42804', '42501', '3F000']);
/** SQLSTATE sumber tidak dapat melayani: kredensial, basis data, batas koneksi, shutdown. */
const UNAVAILABLE_STATES = new Set(['28P01', '28000', '3D000', '53300', '57P01', '57P02', '57P03']);
/** Selisih batas waktu klien terhadap batas waktu server, agar galat server yang tiba lebih dulu. */
const CLIENT_GRACE_MS = 1_000;

export function classifyPostgresError(error: unknown): SqlSourceError {
  if (error instanceof SqlSourceError) return error;
  const state = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  if (state === '57014' || message === 'Query read timeout') {
    return new SqlSourceError('timeout', 'Kueri PostgreSQL melewati batas waktu.', {
      cause: error,
    });
  }
  if (typeof state === 'string' && SCHEMA_STATES.has(state)) {
    return new SqlSourceError('schema', `Skema PostgreSQL tidak sesuai (${state}).`, {
      cause: error,
    });
  }
  if (
    isNetworkError(error) ||
    (typeof state === 'string' && (UNAVAILABLE_STATES.has(state) || state.startsWith('08'))) ||
    /timeout exceeded when trying to connect|Connection terminated/i.test(message)
  ) {
    return new SqlSourceError('unavailable', 'PostgreSQL sumber tidak tersedia.', { cause: error });
  }
  return new SqlSourceError('error', 'PostgreSQL sumber mengembalikan galat.', { cause: error });
}

function sslOption(connection: SqlConnectionDescriptor): pg.PoolConfig['ssl'] {
  switch (connection.tls) {
    case 'disable':
      return false;
    case 'require':
      return { rejectUnauthorized: false };
    case 'verify-full':
      return { rejectUnauthorized: true, servername: connection.host };
  }
}

/**
 * Driver PostgreSQL: transaksi hanya-baca bawaan untuk setiap sesi, `statement_timeout` per kueri
 * (ADR-015 §5 butir 4), dan pool sebesar `pool_max`. Sesi tidak diubah selain dua pengaturan itu
 * agar logika view System Owner (misalnya `now()`) tetap berjalan seperti adanya.
 */
export function createPostgresDriver(
  connection: SqlConnectionDescriptor,
  credentials: SqlCredentials,
  onBackgroundError: (error: Error) => void,
  endpoint?: SqlEndpoint,
): SqlDriver {
  const pool = new pg.Pool({
    host: endpoint?.host ?? connection.host,
    port: endpoint?.port ?? connection.port,
    database: connection.database,
    user: credentials.user,
    password: credentials.password,
    ssl: sslOption(connection),
    max: connection.pool_max,
    connectionTimeoutMillis: Math.min(connection.statement_timeout_ms, 2_000),
    idleTimeoutMillis: 30_000,
    application_name: 'apihub-data-service',
    statement_timeout: connection.statement_timeout_ms,
    options: '-c default_transaction_read_only=on',
    types: typeParsers,
  });
  // Klien menganggur yang putus memancarkan galat lewat pool; tanpa pendengar proses berhenti.
  pool.on('error', (error) => onBackgroundError(error));
  const sessionTimeout = new WeakMap<pg.PoolClient, number>();

  async function withClient<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    let client: pg.PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      throw classifyPostgresError(error);
    }
    let broken = false;
    try {
      return await work(client);
    } catch (error) {
      const failure = classifyPostgresError(error);
      // Batas waktu klien: status koneksi tidak pasti, jangan kembalikan ke pool.
      broken = failure.kind === 'timeout' || failure.kind === 'unavailable';
      throw failure;
    } finally {
      client.release(broken);
    }
  }

  return {
    dialect: POSTGRES_DIALECT,
    timeZone: connection.timezone,
    poolSize: connection.pool_max,
    select(statement: SqlStatement, timeoutMs: number) {
      return withClient(async (client) => {
        if (sessionTimeout.get(client) !== timeoutMs) {
          // Bilangan bulat dari kode (sudah diperiksa dialek), bukan masukan client.
          assertTimeoutMs(timeoutMs);
          await client.query(`SET statement_timeout = ${timeoutMs}`);
          sessionTimeout.set(client, timeoutMs);
        }
        const result = await client.query<Record<string, unknown>>({
          text: statement.text,
          values: [...statement.values],
          query_timeout: timeoutMs + CLIENT_GRACE_MS,
        } as pg.QueryConfig);
        return result.rows;
      });
    },
    columns(schema: string | undefined, relation: string) {
      return withClient(async (client) => {
        const result = await client.query<{
          column_name: string;
          data_type: string;
          is_nullable: string;
        }>(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns
           WHERE table_schema = $1 AND table_name = $2`,
          [schema ?? 'public', relation],
        );
        const columns = new Map<string, ColumnInfo>();
        for (const row of result.rows) {
          columns.set(row.column_name, {
            kind: postgresColumnKind(row.data_type),
            dataType: row.data_type,
            nullable: row.is_nullable === 'YES',
          });
        }
        return columns;
      });
    },
    close: () => pool.end(),
  };
}
