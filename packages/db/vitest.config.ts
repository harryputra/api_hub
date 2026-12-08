import { defineConfig } from 'vitest/config';

// Uji integrasi membutuhkan PostgreSQL 17 dan Valkey sungguhan (TEST_DATABASE_ADMIN_URL,
// TEST_REDIS_URL); tanpa variabel itu uji integrasi dilewati dan hanya uji unit yang berjalan.
export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**', 'src/index.ts', 'src/seed/run-*.ts', 'src/testing/**'],
      reporter: ['text', 'lcov'],
    },
  },
});
