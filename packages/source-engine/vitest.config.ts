import { defineConfig } from 'vitest/config';

// Mesin deklaratif menegakkan batas baris, filter, dan pseudonim untuk semua resource ADR-015:
// ambang cakupan sama dengan modul otorisasi (SDD §12.4). Driver pg/mysql2 hanya dapat diuji
// terhadap basis data sungguhan (test/integration.spec.ts, butuh stack pilot), jadi tidak diberi
// ambang agar `test:cov` tetap jalan tanpa stack itu.
const strict = { lines: 90, branches: 85, functions: 90, statements: 90 };

export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'],
      reporter: ['text', 'lcov'],
      thresholds: {
        'src/*.ts': strict,
        'src/http/**': strict,
        'src/sql/{builder,columns,dialect,driver,sql-engine}.ts': strict,
      },
    },
  },
});
