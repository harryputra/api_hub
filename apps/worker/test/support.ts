import type { PolicyRedis, PrismaClient } from '@apihub/db';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import type { WorkerConfig } from '../src/config.js';
import { configureHttp } from '../src/http/configure.js';
import { createWorkerMetrics, type WorkerMetrics } from '../src/metrics.js';
import type { WorkerRuntime } from '../src/runtime.js';

export function testConfig(overrides: Partial<WorkerConfig> = {}): WorkerConfig {
  return {
    PORT: 0,
    HOST: '127.0.0.1',
    METRICS_PORT: 0,
    METRICS_HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgresql://apihub_worker@127.0.0.1:5432/apihub',
    DATABASE_POOL_MAX: 5,
    REDIS_URL: 'redis://127.0.0.1:6379',
    POLICY_DEFAULT_PER_MINUTE: 120,
    POLICY_DEFAULT_PER_DAY: 50_000,
    OUTBOX_POLL_INTERVAL_MS: 1_000,
    OUTBOX_BATCH_SIZE: 50,
    OUTBOX_MAX_ATTEMPTS: 8,
    HEARTBEAT_INTERVAL_MS: 3_600_000,
    META_CHECK_INTERVAL_MS: 3_600_000,
    PROBLEM_TYPE_BASE_URL: 'https://api.test/problems',
    ...overrides,
  };
}

/** Runtime uji: koneksi milik uji, jadi `close` tidak menutupnya. */
export function testRuntime(prisma: PrismaClient, redis: PolicyRedis): WorkerRuntime {
  return { prisma, redis, close: () => Promise.resolve() };
}

export interface TestApp {
  readonly app: NestExpressApplication;
  readonly metrics: WorkerMetrics;
}

export async function createTestApp(
  config: WorkerConfig,
  runtime: WorkerRuntime,
  scheduleJobs: boolean,
): Promise<TestApp> {
  const metrics = createWorkerMetrics();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register({ config, version: 'test', metrics, runtime, scheduleJobs })],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  configureHttp(app, metrics, config.PROBLEM_TYPE_BASE_URL);
  await app.init();
  return { app, metrics };
}

/** URL Redis uji dengan indeks basis data sendiri agar paket lain yang berjalan paralel tidak bentrok. */
export function redisUrlWithDatabase(url: string, index: number): string {
  const parsed = new URL(url);
  parsed.pathname = `/${index}`;
  return parsed.toString();
}

/** Jumlah semua deret metrik yang labelnya cocok (label lain dijumlahkan). */
export async function metricValue(
  metrics: WorkerMetrics,
  name: string,
  labels: Record<string, string> = {},
): Promise<number> {
  const metric = metrics.registry.getSingleMetric(name);
  if (!metric) return 0;
  const { values } = await metric.get();
  return values
    .filter((value) =>
      Object.entries(labels).every(([key, expected]) => String(value.labels[key]) === expected),
    )
    .reduce((total, value) => total + value.value, 0);
}

export async function waitFor(check: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Kondisi tidak tercapai dalam ${timeoutMs} ms.`);
}
