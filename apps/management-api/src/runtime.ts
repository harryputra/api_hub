import {
  createPolicyRedis,
  createPrismaClient,
  type PolicyRedis,
  type PrismaClient,
} from '@apihub/db';
import { TokenVerifier } from './auth/token-verifier.js';
import type { ManagementConfig } from './config.js';

/** Sumber daya proses yang dibuat sekali di `main.ts`; uji menyuntikkan versinya sendiri. */
export interface ManagementRuntime {
  readonly prisma: PrismaClient;
  readonly redis: PolicyRedis;
  readonly tokenVerifier: TokenVerifier;
  close(): Promise<void>;
}

const SERVICE_NAME = 'management-api';

export function createRuntime(config: ManagementConfig): ManagementRuntime {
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
  const tokenVerifier = new TokenVerifier({
    issuer: config.TOKEN_ISSUER,
    audience: config.TOKEN_AUDIENCE,
    jwksUrl: config.JWKS_URL,
  });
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
