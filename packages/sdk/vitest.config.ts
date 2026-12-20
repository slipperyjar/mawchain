import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // e2e against localnet runs only with DEGEN_E2E=1 (`pnpm test:e2e`).
    exclude: process.env.DEGEN_E2E === '1' ? [] : ['test/e2e/**'],
    testTimeout: 30_000,
  },
});
