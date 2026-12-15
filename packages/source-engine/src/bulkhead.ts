/** Antrean bulkhead penuh atau waktu tunggu habis; dipetakan ke 503 tanpa memanggil sumber. */
export class BulkheadFullError extends Error {
  constructor() {
    super('Kapasitas koneksi sumber penuh.');
    this.name = 'BulkheadFullError';
  }
}

interface Waiter {
  grant(): void;
}

/**
 * Pembatas konkurensi per koneksi sumber (SDD §5.6 bulkhead). Kapasitas sama dengan ukuran pool
 * sehingga request tidak pernah menunggu di antrean driver yang tidak mengenal tenggat. Antrean
 * tunggu pendek dan dibatasi tenggat request; selebihnya ditolak segera.
 */
export class Bulkhead {
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(
    private readonly capacity: number,
    private readonly maxQueue: number,
    private readonly maxWaitMs: number,
  ) {}

  /** Mengembalikan fungsi pelepas; melempar `BulkheadFullError` bila tidak ada slot. */
  acquire(deadline: number): Promise<() => void> {
    if (this.active < this.capacity) {
      this.active += 1;
      return Promise.resolve(this.releaser());
    }
    const wait = Math.min(deadline - Date.now(), this.maxWaitMs);
    if (this.waiters.length >= this.maxQueue || wait <= 0) {
      return Promise.reject(new BulkheadFullError());
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        grant: () => {
          clearTimeout(timer);
          resolve(this.releaser());
        },
      };
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new BulkheadFullError());
      }, wait);
      this.waiters.push(waiter);
    });
  }

  get inUse(): number {
    return this.active;
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      // Slot langsung berpindah ke penunggu berikutnya; hitungan aktif tidak berubah.
      if (next) next.grant();
      else this.active -= 1;
    };
  }
}
