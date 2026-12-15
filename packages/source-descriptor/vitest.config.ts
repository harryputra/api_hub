import { defineConfig } from 'vitest/config';

// Validasi deskriptor adalah gerbang keamanan K-7 (ADR-015): ambang cakupan sama dengan modul
// otorisasi (SDD §12.4).
export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'],
      reporter: ['text', 'lcov'],
      thresholds: { lines: 90, branches: 85, functions: 90, statements: 90 },
    },
  },
});
