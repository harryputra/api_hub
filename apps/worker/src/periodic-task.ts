/**
 * Tugas berkala yang tidak pernah tumpang tindih: putaran berikutnya dijadwalkan setelah putaran
 * sebelumnya selesai. Galat dilaporkan lewat `onError` dan jadwal tetap berjalan.
 */
export class PeriodicTask {
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | undefined;
  private stopped = true;

  constructor(
    readonly name: string,
    private readonly intervalMs: number,
    private readonly run: () => Promise<void>,
    private readonly onError: (task: string, error: unknown) => void,
  ) {}

  start(initialDelayMs = 0): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(initialDelayMs);
  }

  /** Menghentikan jadwal dan menunggu putaran yang sedang berjalan selesai. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.inFlight;
  }

  get running(): boolean {
    return !this.stopped;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.inFlight = this.run()
        .catch((error: unknown) => this.onError(this.name, error))
        .finally(() => {
          this.inFlight = undefined;
          this.schedule(this.intervalMs);
        });
    }, delayMs);
    this.timer.unref();
  }
}
