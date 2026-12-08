import { defineConfig } from 'vitest/config';

// Uji integrasi membutuhkan PostgreSQL 17 dan Valkey sekali pakai (TEST_DATABASE_ADMIN_URL,
// TEST_REDIS_URL); tanpa variabel itu hanya uji unit yang berjalan. Ambang cakupan SDD §12.4
// hanya ditegakkan bila uji integrasi ikut berjalan: guard, identitas, dan layanan grant
// bergantung pada PostgreSQL sehingga cakupan uji unit saja tidak mewakili.
const integrationEnabled = Boolean(process.env['TEST_DATABASE_ADMIN_URL']);

export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/main.ts'],
      reporter: ['text', 'lcov'],
      ...(integrationEnabled
        ? {
            thresholds: {
              'src/auth/**': { lines: 90, branches: 85 },
              'src/grants/**': { lines: 90, branches: 85 },
            },
          }
        : {}),
    },
  },
});
