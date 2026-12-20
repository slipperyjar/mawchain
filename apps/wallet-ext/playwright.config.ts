import { defineConfig } from '@playwright/test';

/**
 * Extension E2E on a running localnet (P08 §7). `DEGEN_E2E=1 pnpm --filter @degen/wallet-ext e2e`
 * after `make -C chain localnet` (or `pnpm dev:stack`). The extension is built in development mode
 * (local network) by the global setup.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 240_000,
  expect: { timeout: 30_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: { trace: 'off' },
});
