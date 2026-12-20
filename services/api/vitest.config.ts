import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // e2e against a running localnet + services only with DEGEN_E2E=1 (`pnpm test:e2e`).
    // Integration tests need TEST_DATABASE_URL and TEST_REDIS_URL (skipped locally without them,
    // required in CI).
    exclude: process.env.DEGEN_E2E === '1' ? [] : ['test/e2e/**'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // integration tests share the suite database
    fileParallelism: false,
  },
});
