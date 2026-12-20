import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // e2e/*.spec.ts are Playwright tests (`pnpm e2e`).
    include: ['test/**/*.test.ts'],
  },
});
