import type { SqlConnectionDescriptor } from '@apihub/source-descriptor';
import mysql, { type PoolOptions, type RowDataPacket } from 'mysql2/promise';
import { zoneOffsetMs } from '../timezone.js';
import type { SqlStatement } from './builder.js';
import { mysqlColumnKind, type ColumnInfo } from './columns.js';
import { MYSQL_DIALECT } from './dialect.js';
import {
  isNetworkError,
  SqlSourceError,
  type SqlCredentials,
  type SqlDriver,
  type SqlEndpoint,
} from './driver.js';

const TIMEOUT_CODES = new Set(['ER_QUERY_TIMEOUT', 'PROTOCOL_SEQUENCE_TIMEOUT']);
const SCHEMA_CODES = new Set([
  'ER_BAD_FIELD_ERROR',
  'ER_NO_SUCH_TABLE',
  'ER_VIEW_INVALID',
  'ER_TABLEACCESS_DENIED_ERROR',
  'ER_COLUMNACCESS_DENIED_ERROR',
]);
const UNAVAILABLE_CODES = new Set([
  'ER_ACCESS_DENIED_ERROR',
  'ER_DBACCESS_DENIED_ERROR',
  'ER_BAD_DB_ERROR',
  'ER_CON_COUNT_ERROR',
  'ER_TOO_MANY_USER_CONNECTIONS',
  'ER_SERVER_SHUTDOWN',
  'PROTOCOL_CONNECTION_LOST',
]);
const CLIENT_GRACE_MS = 1_000;

export function classifyMysqlError(error: unknown): SqlSourceError {
  if (error instanceof SqlSourceError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && TIMEOUT_CODES.has(code)) {
    return new SqlSourceError('timeout', 'Kueri MySQL melewati batas waktu.', { cause: error });
  }
  if (typeof code === 'string' && SCHEMA_CODES.has(code)) {
    return new SqlSourceError('schema', `Skema MySQL tidak sesuai (${code}).`, { cause: error });
  }
  if (isNetworkError(error) || (typeof code === 'string' && UNAVAILABLE_CODES.has(code))) {
    return new SqlSourceError('unavailable', 'MySQL sumber tidak tersedia.', { cause: error });
  }
  return new SqlSourceError('error', 'MySQL sumber mengembalikan galat.', { cause: error });
}

function sslOption(connection: SqlConnectionDescriptor): PoolOptions['ssl'] {
  switch (connection.tls) {
    case 'disable':
      return undefined;
    case 'require':
      return { rejectUnauthorized: false };
    case 'verify-full':
      return { rejectUnauthorized: true };
  }
}

/**
 * Driver MySQL: sesi hanya-baca, hint `MAX_EXECUTION_TIME` per kueri (dari dialek), prepared
 * statement sungguhan lewat `execute`, dan tanggal/waktu sebagai teks mentah. Zona waktu sesi
 * tidak diubah agar view System Owner tetap berperilaku sama; kolom TIMESTAMP hanya diterima bila
 * zona sesi sama dengan zona koneksi deskriptor.
 */
export function createMysqlDriver(
  connection: SqlConnectionDescriptor,
  credentials: SqlCredentials,
  onBackgroundError: (error: Error) => void,
  endpoint?: SqlEndpoint,
): SqlDriver {
  const ssl = sslOption(connection);
  const pool = mysql.createPool({
    host: endpoint?.host ?? connection.host,
    port: endpoint?.port ?? connection.port,
    database: connection.database,
    user: credentials.user,
    password: credentials.password,
    ...(ssl ? { ssl } : {}),
    connectionLimit: connection.pool_max,
    maxIdle: connection.pool_max,
    idleTimeout: 30_000,
    waitForConnections: true,
    queueLimit: 0,
    connectTimeout: Math.min(connection.statement_timeout_ms, 2_000),
    enableKeepAlive: true,
    charset: 'utf8mb4',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    multipleStatements: false,
    namedPlaceholders: false,
  });
  // The promise pool re-emits the core pool's callback-style connection here. A command queued
  // in this listener runs before the acquirer's first query; on failure the session is destroyed
  // so no statement ever runs outside a read-only session.
  pool.pool.on('connection', (session) => {
    session.query('SET SESSION TRANSACTION READ ONLY', (error: Error | null) => {
      if (error) {
        session.destroy();
        onBackgroundError(error);
      }
    });
  });

  async function sessionOffsetSeconds(): Promise<number> {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) AS offset_seconds',
    );
    return Number(rows[0]?.['offset_seconds']);
  }

  return {
    dialect: MYSQL_DIALECT,
    timeZone: connection.timezone,
    poolSize: connection.pool_max,
    async select(statement: SqlStatement, timeoutMs: number) {
      try {
        const [rows] = await pool.execute<RowDataPacket[]>(
          { sql: statement.text, timeout: timeoutMs + CLIENT_GRACE_MS },
          [...statement.values] as (string | number | boolean | null)[],
        );
        return rows as Record<string, unknown>[];
      } catch (error) {
        throw classifyMysqlError(error);
      }
    },
    async columns(schema: string | undefined, relation: string) {
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type, IS_NULLABLE AS is_nullable
           FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
          [schema ?? connection.database, relation],
        );
        const hasTimestamp = rows.some(
          (row) => String(row['data_type']).toLowerCase() === 'timestamp',
        );
        const expectedOffset = Math.round(zoneOffsetMs(Date.now(), connection.timezone) / 1000);
        const sessionMatches = hasTimestamp
          ? (await sessionOffsetSeconds()) === expectedOffset
          : true;
        const columns = new Map<string, ColumnInfo>();
        for (const row of rows) {
          const dataType = String(row['data_type']).toLowerCase();
          const timestampMismatch = dataType === 'timestamp' && !sessionMatches;
          columns.set(String(row['column_name']), {
            kind: timestampMismatch ? 'other' : mysqlColumnKind(dataType),
            dataType: timestampMismatch ? 'timestamp (zona sesi berbeda dari koneksi)' : dataType,
            nullable: row['is_nullable'] === 'YES',
          });
        }
        return columns;
      } catch (error) {
        throw classifyMysqlError(error);
      }
    },
    close: () => pool.end(),
  };
}
