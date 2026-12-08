export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  /** Detik sampai jendela berikutnya (header `RateLimit-Reset`/`Retry-After`). */
  readonly resetSeconds: number;
}

const WINDOW_MS = 60_000;
const SWEEP_THRESHOLD = 10_000;

/**
 * Batas laju control plane per pengguna, jendela tetap satu menit (SDD §8.4: 300 per menit).
 * R0 menghitung per instance di memori; dengan N replika batas efektifnya N kali lipat.
 * Penghitung bersama di Redis menyusul bila Management API berjalan lebih dari satu replika.
 */
export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(private readonly limit: number) {}

  consume(key: string, now: number = Date.now()): RateLimitDecision {
    const start = now - (now % WINDOW_MS);
    const current = this.windows.get(key);
    const window = current && current.start === start ? current : { start, count: 0 };
    window.count += 1;
    this.windows.set(key, window);
    if (this.windows.size > SWEEP_THRESHOLD) this.sweep(start);
    const resetSeconds = Math.max(1, Math.ceil((start + WINDOW_MS - now) / 1000));
    return {
      allowed: window.count <= this.limit,
      limit: this.limit,
      remaining: Math.max(0, this.limit - window.count),
      resetSeconds,
    };
  }

  private sweep(currentStart: number): void {
    for (const [key, window] of this.windows) {
      if (window.start < currentStart) this.windows.delete(key);
    }
  }
}
