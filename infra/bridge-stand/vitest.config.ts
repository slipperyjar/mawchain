import { defineConfig } from 'vitest/config';

/** Unit tests of the stand helpers; the scenarios need a running stand (vitest.scenarios.config.ts). */
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
