import { ApiProblem } from '@apihub/contracts';
import { POLICY_TIMING, rateDayKey, rateMinuteKey } from '@apihub/policy';
import type { Redis } from 'ioredis';
import { PolicyUnavailableError } from '../policy/policy-resolver.js';

export interface QuotaCounts {
  readonly minute: number;
  readonly day: number;
}

/** Penghitung jendela tetap; diimplementasikan `RedisQuotaCounter`, diganti di uji. */
export interface QuotaCounter {
  increment(clientId: string, minuteEpoch: number, day: string): Promise<QuotaCounts>;
}

export interface QuotaLimits {
  readonly per_minute: number;
  readonly per_day: number;
}

export class RedisQuotaCounter implements QuotaCounter {
  constructor(private readonly redis: Redis) {}

  async increment(clientId: string, minuteEpoch: number, day: string): Promise<QuotaCounts> {
    const minuteKey = rateMinuteKey(clientId, minuteEpoch);
    const dayKey = rateDayKey(clientId, day);
    const results = await this.redis
      .multi()
      .incr(minuteKey)
      .expire(minuteKey, POLICY_TIMING.rateMinuteTtlSeconds, 'NX')
      .incr(dayKey)
      .expire(dayKey, POLICY_TIMING.rateDayTtlSeconds, 'NX')
      .exec();
    const minute = results?.[0];
    const daily = results?.[2];
    if (!minute || minute[0] || !daily || daily[0]) {
      throw minute?.[0] ?? daily?.[0] ?? new Error('Transaksi kuota dibatalkan.');
    }
    return { minute: Number(minute[1]), day: Number(daily[1]) };
  }
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10).replaceAll('-', '');
}

/**
 * Kuota per client di Data Service (bukan gateway): jendela tetap per menit dan per hari UTC
 * (SDD §5.1 modul quota). Penghitung gagal berarti request ditolak 503 (fail closed, SDD §5.1).
 */
export class RateLimiter {
  constructor(private readonly counter: QuotaCounter) {}

  /** Mengembalikan header `RateLimit-*` untuk respons sukses; melempar 429 bila batas terlampaui. */
  async consume(
    clientId: string,
    limits: QuotaLimits,
    now: number,
  ): Promise<Record<string, string>> {
    const nowSeconds = Math.floor(now / 1000);
    const minuteEpoch = Math.floor(nowSeconds / 60);
    const minuteReset = 60 - (nowSeconds % 60);
    let counts: QuotaCounts;
    try {
      counts = await this.counter.increment(clientId, minuteEpoch, utcDay(now));
    } catch (error) {
      throw new PolicyUnavailableError('quota_unavailable', error);
    }
    const headers = {
      'RateLimit-Limit': String(limits.per_minute),
      'RateLimit-Remaining': String(Math.max(0, limits.per_minute - counts.minute)),
      'RateLimit-Reset': String(minuteReset),
    };
    if (counts.day > limits.per_day) {
      const dayReset = 86_400 - (nowSeconds % 86_400);
      throw new ApiProblem('QUOTA_EXCEEDED', {
        headers: { ...headers, 'Retry-After': String(dayReset) },
      });
    }
    if (counts.minute > limits.per_minute) {
      throw new ApiProblem('RATE_LIMITED', {
        headers: { ...headers, 'Retry-After': String(minuteReset) },
      });
    }
    return headers;
  }
}
