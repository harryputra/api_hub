import { defineConfig } from 'vitest/config';

// Ambang cakupan SDD §12.4 sama dengan modul auth Data Service: baris ≥90%, cabang ≥85%.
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
