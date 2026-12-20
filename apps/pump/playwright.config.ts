import { APP_PORTS } from '@degen/config';
import { defineConfig, devices } from '@playwright/test';

/**
 * Pump E2E on the localnet (P11 §6): deploy with a first buy → two other accounts buy → a sell →
 * buy to graduation → the panel switches to Swap → a comment with an image → claim creator fees.
 *
 * Needs the running stack (`pnpm dev:stack`: degend, postgres, redis, indexer, API). The app dev
 * server starts here unless one already runs on the Pump port. Wallets are a Keplr stand-in over
 * the TEST ONLY public mnemonics (e2e/keplr.ts).
 * PW_CHROMIUM_PATH points Playwright at a pre-installed Chromium instead of `playwright install`.
 */
const port = APP_PORTS.pump;
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  timeout: 240_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  use: {
    // 127.0.0.1, not localhost: the local API is 127.0.0.1:8080 and its SameSite=Lax session
    // cookie is only sent same-site (README "Local sign-in").
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'off',
    reducedMotion: 'reduce',
    actionTimeout: 20_000,
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 900 },
        launchOptions: { executablePath },
      },
    },
  ],
  webServer: {
    command: 'pnpm dev',
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
