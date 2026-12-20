import { defineConfig } from '@playwright/test';
import { APP_PORTS } from '@degen/config';

// Names e2e against a running localnet (degend + indexer + API, `pnpm dev:stack`). Playwright builds
// nothing: `pnpm --filter @degen/names e2e` runs `build:e2e` first and the web server serves .tmp/dist-e2e/.
export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  webServer: {
    command: `pnpm exec vite preview --outDir .tmp/dist-e2e --port ${APP_PORTS.names} --strictPort`,
    url: `http://localhost:${APP_PORTS.names}/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
  use: {
    baseURL: `http://localhost:${APP_PORTS.names}`,
    viewport: { width: 390, height: 844 },
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
});
