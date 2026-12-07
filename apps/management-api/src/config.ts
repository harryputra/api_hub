import { loadConfig } from '@apihub/observability';
import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65_535);
const positiveInt = z.coerce.number().int().positive();

/**
 * Konfigurasi Management API (SDD §10.5), divalidasi saat start. Setiap kunci dapat dibaca dari
 * berkas Docker secret lewat `<KUNCI>_FILE`.
 */
export const managementConfigSchema = z.object({
  PORT: port.default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  /** Port internal `/metrics`; tidak pernah dirutekan gateway (SDD §7.2). */
  METRICS_PORT: port.default(9464),
  METRICS_HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Role `apihub_mgmt` (SDD §6.4). */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: positiveInt.max(100).default(10),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Pengguna ACL `cp` (SDD §6.5). */
  REDIS_USERNAME: z.string().min(1).optional(),
  REDIS_PASSWORD: z.string().min(1).optional(),
  /** `iss` persis realm `apihub-portal`, misalnya http://localhost:18080/realms/apihub-portal. */
  TOKEN_ISSUER: z.url(),
  TOKEN_AUDIENCE: z.string().min(1).default('api-hub-management'),
  /** JWKS realm `apihub-portal`, dijangkau lewat jaringan internal. */
  JWKS_URL: z.url({ protocol: /^https?$/ }),
  /** Batas laju bawaan snapshot `ClientPolicy` R0 (SDD §7.5). */
  POLICY_DEFAULT_PER_MINUTE: positiveInt.default(120),
  POLICY_DEFAULT_PER_DAY: positiveInt.default(50_000),
  PROBLEM_TYPE_BASE_URL: z.url().default('https://api.polman-bandung.ac.id/problems'),
  /** Batas laju control plane per pengguna (SDD §8.4); dihitung per instance di R0. */
  RATE_LIMIT_PER_MINUTE: positiveInt.default(300),
  HEARTBEAT_INTERVAL_MS: positiveInt.min(1_000).default(60_000),
});

export type ManagementConfig = z.infer<typeof managementConfigSchema>;

export function loadManagementConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ManagementConfig {
  return loadConfig(managementConfigSchema, env);
}
