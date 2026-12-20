import { defineConfig } from 'vitest/config';

/** E2E scenarios: one running stand, strictly sequential, minutes per scenario. */
export default defineConfig({
  test: {
    include: ['scenarios/**/*.test.ts'],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 360_000,
    hookTimeout: 360_000,
    bail: 1,
  },
});
