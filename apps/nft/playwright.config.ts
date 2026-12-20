import { APP_PORTS } from '@degen/config';
import { defineConfig, devices } from '@playwright/test';

/**
 * Market E2E on the localnet (P15 §6): a creator launches a 20-item drop with an allowlist phase
 * and a public phase → an allowlisted wallet mints 2 → public mint → reveal → list 5 → sweep 3 →
 * collection offer → acceptance → the creator withdraws proceeds.
 *
 * Needs the running stack (`pnpm dev:stack`: degend, postgres, redis, indexer, API; the indexer
 * reads collection metadata from the local API, see README "Local media"). The app dev server
 * starts here unless one already runs on the Market port. Wallets are a Keplr stand-in over the
 * TEST ONLY public mnemonics (e2e/keplr.ts).
 * PW_CHROMIUM_PATH points Playwright at a pre-installed Chromium instead of `playwright install`.
 */
const port = APP_PORTS.nft;
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  // mint phases have minute granularity: the scenario waits for two phase starts
  timeout: 900_000,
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
