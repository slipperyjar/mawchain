import { defineConfig } from 'vitest/config';

// Repo-level tests (lint rules, repository layout). Package tests run through `turbo run test`.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
