import { defineConfig } from '@playwright/test';

// E2E against the running localnet (`pnpm dev:stack` first). Browser-based app tests join here
// as apps land (P07+); `.github/workflows/e2e.yml` runs this suite against docker in CI.
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
});
