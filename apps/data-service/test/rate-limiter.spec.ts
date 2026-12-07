import { ApiProblem } from '@apihub/contracts';
import { describe, expect, it } from 'vitest';
import { PolicyUnavailableError } from '../src/policy/policy-resolver.js';
import { RateLimiter } from '../src/quota/rate-limiter.js';
import { MemoryQuotaCounter } from './support.js';

const NOW = Date.parse('2026-12-08T10:15:42Z');

async function problemOf(promise: Promise<unknown>): Promise<ApiProblem> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiProblem) return error;
    throw error;
  }
  throw new Error('Seharusnya ditolak.');
}

describe('RateLimiter', () => {
  it('mengembalikan header RateLimit-* untuk jendela menit berjalan', async () => {
    const limiter = new RateLimiter(new MemoryQuotaCounter());
    expect(await limiter.consume('c', { per_minute: 3, per_day: 100 }, NOW)).toEqual({
      'RateLimit-Limit': '3',
      'RateLimit-Remaining': '2',
      'RateLimit-Reset': '18',
    });
  });

  it('429 RATE_LIMITED dengan Retry-After setelah batas per menit', async () => {
    const limiter = new RateLimiter(new MemoryQuotaCounter());
    const limits = { per_minute: 2, per_day: 100 };
    await limiter.consume('c', limits, NOW);
    await limiter.consume('c', limits, NOW);
    const problem = await problemOf(limiter.consume('c', limits, NOW));
    expect(problem.code).toBe('RATE_LIMITED');
    expect(problem.headers).toMatchObject({ 'Retry-After': '18', 'RateLimit-Remaining': '0' });
    expect((await limiter.consume('c', limits, NOW + 60_000))['RateLimit-Remaining']).toBe('1');
  });

  it('429 QUOTA_EXCEEDED sampai pergantian hari UTC', async () => {
    const limiter = new RateLimiter(new MemoryQuotaCounter());
    const limits = { per_minute: 100, per_day: 1 };
    await limiter.consume('c', limits, NOW);
    const problem = await problemOf(limiter.consume('c', limits, NOW));
    expect(problem.code).toBe('QUOTA_EXCEEDED');
    expect(problem.headers['Retry-After']).toBe(String(86_400 - (10 * 3600 + 15 * 60 + 42)));
  });

  it('penghitung gagal berarti 503 (fail closed)', async () => {
    const counter = new MemoryQuotaCounter();
    counter.failing = true;
    const problem = await problemOf(
      new RateLimiter(counter).consume('c', { per_minute: 1, per_day: 1 }, NOW),
    );
    expect(problem).toBeInstanceOf(PolicyUnavailableError);
    expect((problem as PolicyUnavailableError).reason).toBe('quota_unavailable');
  });
});
