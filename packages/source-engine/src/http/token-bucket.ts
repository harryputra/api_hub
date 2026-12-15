/**
 * Batas laju keluar ke sumber HTTP (`rate_limit_per_second` koneksi). Kapasitas = laju per detik;
 * token boleh dipesan di muka (saldo negatif) selama waktu tunggunya masih dalam batas pemanggil.
 */
export class TokenBucket {
  private tokens: number;
  private updatedAt: number;
  private readonly capacity: number;

  constructor(
    private readonly ratePerSecond: number,
    private readonly now: () => number = Date.now,
  ) {
    this.capacity = Math.max(1, ratePerSecond);
    this.tokens = this.capacity;
    this.updatedAt = now();
  }

  /**
   * Memesan satu token. Mengembalikan lama tunggu (ms) sebelum request boleh dikirim, atau `null`
   * bila tunggu melebihi `maxWaitMs` (token tidak dipesan).
   */
  reserve(maxWaitMs: number): number | null {
    const now = this.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.updatedAt) / 1000) * this.ratePerSecond,
    );
    this.updatedAt = now;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return 0;
    }
    const waitMs = Math.ceil(((1 - this.tokens) / this.ratePerSecond) * 1000);
    if (waitMs > maxWaitMs) return null;
    this.tokens -= 1;
    return waitMs;
  }
}
