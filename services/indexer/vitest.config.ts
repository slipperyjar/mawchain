import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Integration tests need TEST_DATABASE_URL and TEST_REDIS_URL (skipped locally without them,
    // required in CI). The live check against localnet is the reconcile command (README).
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // integration tests share the suite database
    fileParallelism: false,
  },
});
