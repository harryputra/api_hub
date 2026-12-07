import { randomUUID } from 'node:crypto';
import { createLogger } from '@apihub/observability';
import {
  POLICY_DENYLIST_KEY,
  POLICY_INVALIDATE_CHANNEL,
  POLICY_META_KEY,
  policyKey,
  rateDayKey,
  rateMinuteKey,
  SECURITY_STREAM,
  WRITE_POLICY_LUA,
} from '@apihub/policy';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RedisSecurityEventSink } from '../src/guard/record-guard.js';
import { createDataServiceMetrics } from '../src/metrics.js';
import { RedisPolicyStore } from '../src/policy/redis-policy-store.js';
import { RedisQuotaCounter } from '../src/quota/rate-limiter.js';
import { createRuntime } from '../src/runtime.js';
import { clientPolicy, testConfig } from './support.js';

/**
 * Uji terhadap Valkey sungguhan. Wajib instance uji khusus (mis. `docker run -p 127.0.0.1:16398:6379
 * valkey/valkey:8.1-alpine`) karena kunci meta dan daftar tolak bersifat global. Dilewati bila
 * `TEST_REDIS_URL` tidak diisi; CI mengisinya.
 */
const url = process.env['TEST_REDIS_URL'];

describe.runIf(url)('Redis Data Service (integrasi Valkey)', () => {
  let redis: Redis;

  beforeAll(() => {
    redis = new Redis(url ?? '', { maxRetriesPerRequest: 1 });
  });

  afterAll(async () => {
    await redis.quit();
  });

  it('RedisPolicyStore membaca meta, daftar tolak, dan snapshot tulisan Lua bersyarat', async () => {
    const clientId = `uji-${randomUUID()}`;
    await redis.del(POLICY_META_KEY, POLICY_DENYLIST_KEY);
    const store = new RedisPolicyStore(redis);
    expect(await store.readGlobal()).toEqual({ meta: null, denylist: new Set() });

    await redis.hset(POLICY_META_KEY, { refreshed_at: '2026-12-08T00:00:00.000Z', writer: 'uji' });
    await redis.sadd(POLICY_DENYLIST_KEY, 'client-darurat');
    expect(await store.readGlobal()).toEqual({
      meta: { refreshed_at: '2026-12-08T00:00:00.000Z', writer: 'uji' },
      denylist: new Set(['client-darurat']),
    });

    const policy = clientPolicy({ client_id: clientId, generation: 3 });
    const write = (generation: number) =>
      redis.eval(
        WRITE_POLICY_LUA,
        1,
        policyKey(clientId),
        String(generation),
        JSON.stringify({ ...policy, generation }),
        POLICY_INVALIDATE_CHANNEL,
        clientId,
      );
    expect(await write(3)).toBe(1);
    expect(await write(2)).toBe(0);
    expect(JSON.parse((await store.readSnapshot(clientId)) ?? 'null')).toMatchObject({
      generation: 3,
    });
    expect(await store.readSnapshot(`uji-${randomUUID()}`)).toBeNull();
    await redis.del(policyKey(clientId), POLICY_DENYLIST_KEY, POLICY_META_KEY);
  });

  it('RedisQuotaCounter menghitung atomik dan TTL tidak diperpanjang', async () => {
    const clientId = `uji-${randomUUID()}`;
    const counter = new RedisQuotaCounter(redis);
    expect(await counter.increment(clientId, 1000, '20261208')).toEqual({ minute: 1, day: 1 });
    await redis.expire(rateMinuteKey(clientId, 1000), 50);
    expect(await counter.increment(clientId, 1000, '20261208')).toEqual({ minute: 2, day: 2 });
    expect(await redis.ttl(rateMinuteKey(clientId, 1000))).toBeLessThanOrEqual(50);
    const dayTtl = await redis.ttl(rateDayKey(clientId, '20261208'));
    expect(dayTtl).toBeGreaterThan(172_000);
    await redis.del(rateMinuteKey(clientId, 1000), rateDayKey(clientId, '20261208'));
  });

  it('RedisSecurityEventSink menambahkan event ke stream keamanan', async () => {
    const before = await redis.xlen(SECURITY_STREAM);
    const sink = new RedisSecurityEventSink(redis, () => {
      throw new Error('tidak boleh gagal');
    });
    sink.emit({
      type: 'row_limit_violation',
      client_id: 'uji',
      resource: 'publications',
      dropped: 1,
      request_id: 'req-uji',
      occurred_at: new Date().toISOString(),
    });
    await expect.poll(() => redis.xlen(SECURITY_STREAM)).toBe(before + 1);
  });

  it('createRuntime: health ping, pesan invalidasi diterima, koneksi ditutup', async () => {
    const config = { ...testConfig('http://127.0.0.1:1'), REDIS_URL: url ?? '' };
    const runtime = createRuntime(
      config,
      createDataServiceMetrics(),
      createLogger({ service: 'uji', version: 'uji', level: 'silent' }),
    );
    const received: string[] = [];
    runtime.onInvalidation((target) => received.push(target));
    await expect.poll(() => received.includes('*')).toBe(true);
    await expect.poll(async () => runtime.readiness[0]?.check().catch(() => false)).toBe(true);
    await redis.publish(POLICY_INVALIDATE_CHANNEL, 'client-terdampak');
    await expect.poll(() => received.includes('client-terdampak')).toBe(true);
    await runtime.close();
  });
});
