import { defineConfig } from 'vitest/config';

// Ambang cakupan SDD §12.4 untuk modul auth, policy, access, query, guard, dan pilot Data Service.
export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/main.ts'],
      reporter: ['text', 'lcov'],
      thresholds: {
        'src/auth/**': { lines: 90, branches: 85 },
        'src/policy/**': { lines: 90, branches: 85 },
        'src/access/**': { lines: 90, branches: 85 },
        'src/query/**': { lines: 90, branches: 85 },
        'src/guard/**': { lines: 90, branches: 85 },
        'src/pilot/**': { lines: 90, branches: 85 },
      },
    },
  },
});
