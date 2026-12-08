import { defineConfig } from 'vitest/config';

// Satu berkas berurutan: E2E-02 mencabut grant yang dipakai uji sebelumnya.
export default defineConfig({
  test: {
    include: ['test/**/*.e2e.ts'],
    fileParallelism: false,
    testTimeout: 90_000,
    hookTimeout: 120_000,
    reporters: ['default'],
  },
});
