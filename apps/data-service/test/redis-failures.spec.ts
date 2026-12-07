import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import { RedisSecurityEventSink } from '../src/guard/record-guard.js';
import { RedisPolicyStore } from '../src/policy/redis-policy-store.js';
import { RedisQuotaCounter } from '../src/quota/rate-limiter.js';

type ExecResult = [Error | null, unknown][] | null;

/** Pengganti sempit klien ioredis untuk jalur galat yang sulit dipicu pada Valkey sungguhan. */
function fakeRedis(
  result: ExecResult,
  xadd: () => Promise<string> = () => Promise.resolve('1-0'),
): Redis {
  const chain = {
    hgetall: () => chain,
    smembers: () => chain,
    incr: () => chain,
    expire: () => chain,
    exec: () => Promise.resolve(result),
  };
  return { pipeline: () => chain, multi: () => chain, xadd } as unknown as Redis;
}

describe('jalur galat Redis', () => {
  it('RedisPolicyStore melempar bila pipeline batal atau salah satu perintah gagal', async () => {
    await expect(new RedisPolicyStore(fakeRedis(null)).readGlobal()).rejects.toThrow(/dibatalkan/);
    await expect(
      new RedisPolicyStore(
        fakeRedis([
          [new Error('NOPERM'), null],
          [null, []],
        ]),
      ).readGlobal(),
    ).rejects.toThrow('NOPERM');
    await expect(
      new RedisPolicyStore(
        fakeRedis([
          [null, {}],
          [new Error('NOPERM smembers'), null],
        ]),
      ).readGlobal(),
    ).rejects.toThrow('NOPERM smembers');
    await expect(new RedisPolicyStore(fakeRedis([[null, {}]])).readGlobal()).rejects.toThrow(
      /denylist/,
    );
  });

  it('RedisQuotaCounter melempar bila transaksi batal atau perintah gagal', async () => {
    await expect(
      new RedisQuotaCounter(fakeRedis(null)).increment('c', 1, '20261208'),
    ).rejects.toThrow(/dibatalkan/);
    await expect(
      new RedisQuotaCounter(
        fakeRedis([
          [new Error('OOM'), null],
          [null, 1],
          [null, 1],
          [null, 1],
        ]),
      ).increment('c', 1, 'd'),
    ).rejects.toThrow('OOM');
  });

  it('RedisSecurityEventSink menghitung kegagalan kirim tanpa melempar', async () => {
    let failures = 0;
    const sink = new RedisSecurityEventSink(
      fakeRedis(null, () => Promise.reject(new Error('NOPERM xadd'))),
      () => (failures += 1),
    );
    sink.emit({
      type: 'row_limit_violation',
      client_id: 'c',
      resource: 'publications',
      dropped: 1,
      request_id: 'r',
      occurred_at: new Date().toISOString(),
    });
    await expect.poll(() => failures).toBe(1);
  });
});
