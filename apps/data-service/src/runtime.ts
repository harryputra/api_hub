import { createJwksKeySource } from '@apihub/jwks';
import { INVALIDATE_ALL, POLICY_INVALIDATE_CHANNEL } from '@apihub/policy';
import { Redis, type RedisOptions } from 'ioredis';
import type { Logger } from '@apihub/observability';
import type { DataServiceConfig } from './config.js';
import type { DataServiceDependencies } from './dependencies.js';
import { RedisSecurityEventSink } from './guard/record-guard.js';
import type { DataServiceMetrics } from './metrics.js';
import { RedisPolicyStore } from './policy/redis-policy-store.js';
import { RedisQuotaCounter } from './quota/rate-limiter.js';

const ERROR_LOG_INTERVAL_MS = 10_000;
/** Batas waktu satu pengambilan JWKS Data Service (SDD §9.4). */
const JWKS_TIMEOUT_MS = 2_000;

/** Galat koneksi Redis berulang tiap percobaan sambung ulang; dicatat paling sering tiap 10 detik. */
function throttledErrorLogger(logger: Logger, connection: string): (error: Error) => void {
  let lastLogged = 0;
  return (error) => {
    const now = Date.now();
    if (now - lastLogged < ERROR_LOG_INTERVAL_MS) return;
    lastLogged = now;
    logger.warn({ connection, error: error.message }, 'koneksi Redis bermasalah');
  };
}

/**
 * Koneksi produksi: perintah Redis dibatasi 250 ms dan tidak diantre saat koneksi putus, sehingga
 * kegagalan Redis langsung terlihat dan aturan L1/fail closed berlaku (SDD §9.4).
 */
export function createRuntime(
  config: DataServiceConfig,
  metrics: DataServiceMetrics,
  logger: Logger,
): DataServiceDependencies {
  const base: RedisOptions = {
    ...(config.REDIS_USERNAME ? { username: config.REDIS_USERNAME } : {}),
    ...(config.REDIS_PASSWORD ? { password: config.REDIS_PASSWORD } : {}),
    connectTimeout: 2_000,
    maxRetriesPerRequest: 1,
  };
  const redis = new Redis(config.REDIS_URL, {
    ...base,
    connectionName: 'data-service',
    commandTimeout: 250,
    enableOfflineQueue: false,
  });
  // Koneksi berlangganan terpisah: mode SUBSCRIBE tidak dapat menjalankan perintah lain.
  const subscriber = new Redis(config.REDIS_URL, {
    ...base,
    connectionName: 'data-service-invalidation',
  });
  redis.on('error', throttledErrorLogger(logger, 'command'));
  subscriber.on('error', throttledErrorLogger(logger, 'subscriber'));

  return {
    tokenKeys: createJwksKeySource(config.JWKS_URL, {
      timeoutMs: JWKS_TIMEOUT_MS,
      onRefresh: (outcome, error) => {
        metrics.jwksRefresh.inc({ outcome });
        // Percobaan dibatasi jeda 30 detik (muat awal tiap 10 detik); log tidak perlu dibatasi lagi.
        if (error) logger.warn({ error: error.message }, 'JWKS gagal diambil');
      },
    }),
    policyStore: new RedisPolicyStore(redis),
    quotaCounter: new RedisQuotaCounter(redis),
    securityEvents: new RedisSecurityEventSink(redis, () => metrics.securityEventFailures.inc()),
    readiness: [{ name: 'redis', check: async () => (await redis.ping()) === 'PONG' }],
    onInvalidation(handler) {
      subscriber.on('message', (channel: string, message: string) => {
        if (channel === POLICY_INVALIDATE_CHANNEL) handler(message.slice(0, 256));
      });
      // Pesan yang terbit selama koneksi putus tidak pernah diterima: kosongkan L1 saat tersambung lagi.
      subscriber.on('ready', () => handler(INVALIDATE_ALL));
      subscriber.subscribe(POLICY_INVALIDATE_CHANNEL).catch((error: unknown) => {
        logger.error(
          { error: error instanceof Error ? error.message : String(error) },
          'gagal berlangganan invalidasi',
        );
      });
    },
    async close() {
      await Promise.allSettled([redis.quit(), subscriber.quit()]);
    },
  };
}
