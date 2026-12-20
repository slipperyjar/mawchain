import { defineConfig, devices } from '@playwright/test';

/**
 * Browser checks for @degen/ui (P07):
 * - a11y   — axe (WCAG 2.1 A/AA, AA contrast) over every Storybook story;
 * - visual — screenshots of stories tagged `visual` at 390×844 (baselines in e2e/__screenshots__);
 * - lcp    — LCP of the demo token page (< 1.5 s locally).
 *
 * Needs a fresh build: `pnpm --filter @degen/ui build` (the test:* scripts do it).
 * PW_CHROMIUM_PATH points Playwright at a pre-installed Chromium instead of `playwright install`.
 */
const STORYBOOK_PORT = 6106;
const DEMO_PORT = 6007;
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const mobile = {
  ...devices['Desktop Chrome'],
  viewport: { width: 390, height: 844 },
  launchOptions: { executablePath },
};

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}',
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' },
  },
  use: {
    trace: 'off',
    reducedMotion: 'reduce',
  },
  projects: [
    {
      name: 'a11y',
      testMatch: /a11y\.spec\.ts/,
      use: { ...mobile, baseURL: `http://localhost:${STORYBOOK_PORT}` },
    },
    {
      name: 'visual',
      testMatch: /visual\.spec\.ts/,
      use: { ...mobile, baseURL: `http://localhost:${STORYBOOK_PORT}` },
    },
    {
      name: 'lcp',
      testMatch: /lcp\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { executablePath },
        baseURL: `http://localhost:${DEMO_PORT}`,
      },
    },
  ],
  webServer: [
    {
      command: `tsx scripts/serve-static.ts dist/storybook ${STORYBOOK_PORT}`,
      port: STORYBOOK_PORT,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'vite preview --config demo/vite.config.ts',
      port: DEMO_PORT,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
