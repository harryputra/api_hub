import {
  createPolicyRedis,
  createPrismaClient,
  type PolicyRedis,
  type PrismaClient,
} from '@apihub/db';
import { createJwksKeySource } from '@apihub/jwks';
import type { Logger } from '@apihub/observability';
import { TokenVerifier } from './auth/token-verifier.js';
import type { ManagementConfig } from './config.js';
import type { ManagementMetrics } from './metrics.js';

/** Sumber daya proses yang dibuat sekali di `main.ts`; uji menyuntikkan versinya sendiri. */
export interface ManagementRuntime {
  readonly prisma: PrismaClient;
  readonly redis: PolicyRedis;
  readonly tokenVerifier: TokenVerifier;
  close(): Promise<void>;
}

const SERVICE_NAME = 'management-api';
/** Batas waktu satu pengambilan JWKS realm `apihub-portal`. */
const JWKS_TIMEOUT_MS = 5_000;

export function createRuntime(
  config: ManagementConfig,
  metrics: ManagementMetrics,
  logger: Logger,
): ManagementRuntime {
  const prisma = createPrismaClient({
    connectionString: config.DATABASE_URL,
    maxConnections: config.DATABASE_POOL_MAX,
    applicationName: SERVICE_NAME,
  });
  const redis = createPolicyRedis({
    url: config.REDIS_URL,
    ...(config.REDIS_USERNAME ? { username: config.REDIS_USERNAME } : {}),
    ...(config.REDIS_PASSWORD ? { password: config.REDIS_PASSWORD } : {}),
    connectionName: SERVICE_NAME,
  });
  const tokenKeys = createJwksKeySource(config.JWKS_URL, {
    timeoutMs: JWKS_TIMEOUT_MS,
    onRefresh: (outcome, error) => {
      metrics.jwksRefresh.inc({ outcome });
      // Percobaan dibatasi jeda 30 detik; log tidak perlu dibatasi lagi.
      if (error) logger.warn({ error: error.message }, 'JWKS gagal diambil');
    },
  });
  const tokenVerifier = new TokenVerifier(
    { issuer: config.TOKEN_ISSUER, audience: config.TOKEN_AUDIENCE },
    tokenKeys.getKey,
  );
  return {
    prisma,
    redis,
    tokenVerifier,
    close: () => closeConnections(prisma, redis),
  };
}

/** Menutup Redis lalu PostgreSQL; Redis yang tidak tersambung diputus paksa. */
export async function closeConnections(prisma: PrismaClient, redis: PolicyRedis): Promise<void> {
  await redis.quit().catch(() => redis.disconnect());
  await prisma.$disconnect();
}
