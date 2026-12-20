import { APP_PORTS } from '@degen/config';
import { defineConfig, devices } from '@playwright/test';

/**
 * Swap e2e against a running localnet (`pnpm dev:stack`): real chain, indexer and API, the app on
 * Vite dev (local network). The wallet is a test-only `window.degen` provider that signs in Node
 * with the TEST ONLY genesis mnemonics (e2e/wallet.ts). Run: `DEGEN_E2E=1 pnpm --filter
 * @degen/swap e2e`. Without DEGEN_E2E the specs are skipped.
 */
const port = APP_PORTS.swap;
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'off',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 900 } },
    },
  ],
  webServer: process.env.DEGEN_E2E
    ? {
        command: 'pnpm exec vite',
        url: `http://localhost:${port}`,
        reuseExistingServer: true,
        timeout: 120_000,
      }
    : undefined,
});
