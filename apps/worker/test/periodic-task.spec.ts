import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PeriodicTask } from '../src/periodic-task.js';

describe('PeriodicTask', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('putaran berikutnya dijadwalkan setelah putaran sebelumnya selesai (tidak tumpang tindih)', async () => {
    let active = 0;
    let maxActive = 0;
    let runs = 0;
    const task = new PeriodicTask(
      'uji',
      100,
      async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        runs += 1;
        await new Promise((resolve) => setTimeout(resolve, 250));
        active -= 1;
      },
      () => undefined,
    );
    task.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(maxActive).toBe(1);
    // Tiap putaran 250 ms + jeda 100 ms: putaran ke-1 (t=0), ke-2 (t=350), ke-3 (t=700).
    expect(runs).toBe(3);
    await vi.advanceTimersByTimeAsync(1_000);
    await task.stop();
  });

  it('galat dilaporkan dan jadwal tetap berjalan', async () => {
    const errors: string[] = [];
    let runs = 0;
    const task = new PeriodicTask(
      'gagal',
      50,
      () => {
        runs += 1;
        return Promise.reject(new Error(`putaran ${runs}`));
      },
      (name, error) => errors.push(`${name}: ${(error as Error).message}`),
    );
    task.start();
    await vi.advanceTimersByTimeAsync(120);
    await task.stop();
    expect(errors).toEqual(['gagal: putaran 1', 'gagal: putaran 2', 'gagal: putaran 3']);
  });

  it('stop menunggu putaran berjalan lalu tidak menjadwalkan lagi; start dua kali tidak menggandakan', async () => {
    let finished = 0;
    let runs = 0;
    const task = new PeriodicTask(
      'lama',
      10,
      async () => {
        runs += 1;
        await new Promise((resolve) => setTimeout(resolve, 100));
        finished += 1;
      },
      () => undefined,
    );
    task.start();
    task.start();
    expect(task.running).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    const stopping = task.stop();
    await vi.advanceTimersByTimeAsync(100);
    await stopping;
    expect(finished).toBe(1);
    expect(task.running).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runs).toBe(1);
  });
});
