import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client.js';

export { Prisma, PrismaClient };

/** Klien Prisma atau klien transaksi interaktif; fungsi domain menerima keduanya. */
export type DbClient = Prisma.TransactionClient;

export interface DatabaseOptions {
  /** URL role layanan (`apihub_mgmt`/`apihub_worker`) atau `apihub_owner` untuk seed. */
  readonly connectionString: string;
  readonly maxConnections?: number;
  /** Tampil di `pg_stat_activity`, memudahkan penelusuran koneksi per layanan. */
  readonly applicationName?: string;
  /** Batas waktu satu pernyataan SQL agar kueri macet tidak menahan koneksi pool. */
  readonly statementTimeoutMs?: number;
}

/** PrismaClient dengan driver adapter `pg` (Prisma ORM 7). */
export function createPrismaClient(options: DatabaseOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
    connectionTimeoutMillis: 5_000,
    statement_timeout: options.statementTimeoutMs ?? 15_000,
    ...(options.applicationName ? { application_name: options.applicationName } : {}),
  });
  return new PrismaClient({ adapter });
}

/** Kode galat Prisma untuk pelanggaran indeks unik. */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
