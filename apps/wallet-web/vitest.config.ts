import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: tests need neither Tailwind nor the dev server port.
export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 30_000,
  },
});
