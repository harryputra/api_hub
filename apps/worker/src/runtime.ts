import {
  createPolicyRedis,
  createPrismaClient,
  type PolicyRedis,
  type PrismaClient,
} from '@apihub/db';
import type { WorkerConfig } from './config.js';

/** Sumber daya proses yang dibuat sekali di `main.ts`; uji menyuntikkan versinya sendiri. */
export interface WorkerRuntime {
  readonly prisma: PrismaClient;
  readonly redis: PolicyRedis;
  close(): Promise<void>;
}

const SERVICE_NAME = 'worker';

export function createRuntime(config: WorkerConfig): WorkerRuntime {
  const prisma = createPrismaClient({
    connectionString: config.DATABASE_URL,
    maxConnections: config.DATABASE_POOL_MAX,
    applicationName: SERVICE_NAME,
    // Sinkron penuh membaca semua client dalam satu transaksi; batas per pernyataan tetap berlaku.
    statementTimeoutMs: 30_000,
  });
  const redis = createPolicyRedis({
    url: config.REDIS_URL,
    ...(config.REDIS_USERNAME ? { username: config.REDIS_USERNAME } : {}),
    ...(config.REDIS_PASSWORD ? { password: config.REDIS_PASSWORD } : {}),
    connectionName: SERVICE_NAME,
  });
  return { prisma, redis, close: () => closeConnections(prisma, redis) };
}

/** Menutup Redis lalu PostgreSQL; Redis yang tidak tersambung diputus paksa. */
export async function closeConnections(prisma: PrismaClient, redis: PolicyRedis): Promise<void> {
  await redis.quit().catch(() => redis.disconnect());
  await prisma.$disconnect();
}
