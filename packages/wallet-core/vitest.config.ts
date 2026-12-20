import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    // Vault tests run real PBKDF2 (600k iterations) a few times.
    testTimeout: 60_000,
  },
});
