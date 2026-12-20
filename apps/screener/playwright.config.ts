import { defineConfig } from '@playwright/test';
import { BASE } from './e2e/base';

/**
 * Screener e2e against the running localnet (`pnpm dev:stack`, or `make -C chain localnet` plus
 * the indexer and API): the dev server starts here unless one already listens on the port.
 * `PW_CHROMIUM_PATH` points Playwright at a pre-installed Chromium when its own is not installed.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE,
    trace: 'off',
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
  webServer: {
    command: 'pnpm exec vite --mode development --strictPort --host 127.0.0.1',
    url: BASE,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
