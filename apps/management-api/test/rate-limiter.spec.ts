import { describe, expect, it } from 'vitest';
import { FixedWindowRateLimiter } from '../src/auth/rate-limiter.js';

const MINUTE = 60_000;

describe('FixedWindowRateLimiter', () => {
  it('mengizinkan sampai batas lalu menolak di jendela yang sama', () => {
    const limiter = new FixedWindowRateLimiter(3);
    const start = 10 * MINUTE;
    const decisions = [0, 1, 2, 3].map((offset) =>
      limiter.consume('pengguna-a', start + offset * 1000),
    );
    expect(decisions.map((decision) => decision.allowed)).toEqual([true, true, true, false]);
    expect(decisions.map((decision) => decision.remaining)).toEqual([2, 1, 0, 0]);
    expect(decisions[3]).toMatchObject({ limit: 3, resetSeconds: 57 });
  });

  it('menghitung per kunci dan mereset di jendela berikutnya', () => {
    const limiter = new FixedWindowRateLimiter(1);
    const start = 20 * MINUTE;
    expect(limiter.consume('a', start).allowed).toBe(true);
    expect(limiter.consume('b', start).allowed).toBe(true);
    expect(limiter.consume('a', start + 59_999).allowed).toBe(false);
    expect(limiter.consume('a', start + MINUTE).allowed).toBe(true);
  });

  it('resetSeconds minimal 1 dan membersihkan jendela lama saat kunci menumpuk', () => {
    const limiter = new FixedWindowRateLimiter(5);
    const start = 30 * MINUTE;
    expect(limiter.consume('a', start + MINUTE - 1).resetSeconds).toBe(1);
    for (let index = 0; index <= 10_000; index += 1) limiter.consume(`k${index}`, start);
    const windows = (limiter as unknown as { windows: Map<string, unknown> }).windows;
    expect(windows.size).toBe(10_002);
    // Begitu jendela berganti dan kunci melewati ambang, semua jendela lama dibuang.
    expect(limiter.consume('baru', start + MINUTE).remaining).toBe(4);
    expect(windows.size).toBe(1);
  });
});
