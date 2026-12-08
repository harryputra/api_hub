import { loadConfig } from '@apihub/observability';
import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65_535);
const positiveInt = z.coerce.number().int().positive();

/**
 * Konfigurasi Worker (SDD §5.3, §10.5), divalidasi saat start. Setiap kunci dapat dibaca dari
 * berkas Docker secret lewat `<KUNCI>_FILE`.
 */
export const workerConfigSchema = z.object({
  /** Hanya `/api/health` untuk healthcheck kontainer; tidak pernah dirutekan gateway. */
  PORT: port.default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  METRICS_PORT: port.default(9464),
  METRICS_HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Role `apihub_worker` (SDD §6.4). */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: positiveInt.max(100).default(5),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Pengguna ACL `cp` (SDD §6.5). */
  REDIS_USERNAME: z.string().min(1).optional(),
  REDIS_PASSWORD: z.string().min(1).optional(),
  /** Batas laju bawaan snapshot `ClientPolicy` R0; harus sama dengan Management API. */
  POLICY_DEFAULT_PER_MINUTE: positiveInt.default(120),
  POLICY_DEFAULT_PER_DAY: positiveInt.default(50_000),
  /** Outbox relay: polling tiap 1 detik, backoff eksponensial, mati setelah 8 percobaan (SDD §5.3). */
  OUTBOX_POLL_INTERVAL_MS: positiveInt.min(100).default(1_000),
  OUTBOX_BATCH_SIZE: positiveInt.max(500).default(50),
  OUTBOX_MAX_ATTEMPTS: positiveInt.max(50).default(8),
  /** Heartbeat `policy:meta` (ADR-003 §4). */
  HEARTBEAT_INTERVAL_MS: positiveInt.min(1_000).default(60_000),
  /** Seberapa cepat hilangnya `policy:meta` (Redis kosong) memicu sinkron penuh. */
  META_CHECK_INTERVAL_MS: positiveInt.min(1_000).default(5_000),
  PROBLEM_TYPE_BASE_URL: z.url().default('https://api.polman-bandung.ac.id/problems'),
});

export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export function loadWorkerConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WorkerConfig {
  return loadConfig(workerConfigSchema, env);
}
