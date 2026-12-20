import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { defineConfig } from '@playwright/test';
import { APP_PORTS } from '@degen/config';
import { LocalSigner } from '@degen/sdk';

/*
 * Quests e2e against a running localnet (degend + indexer + API, `pnpm dev:stack`). Playwright
 * builds nothing: `pnpm --filter @degen/quests e2e` runs `build:e2e` first, and the web server
 * serves .tmp/dist-e2e/ with the functions in the same process (tools/dev.ts --preview).
 *
 * The functions must share SESSION_SECRET and INTERNAL_TOKEN with the local API: they come from the
 * process env or from services/api/.env (the file the localnet API container reads).
 */
const apiEnvFile = fileURLToPath(new URL('../../services/api/.env', import.meta.url));
const apiEnv = existsSync(apiEnvFile) ? parseEnv(readFileSync(apiEnvFile, 'utf8')) : {};
const shared = (key: string): string => {
  const v = process.env[key] || apiEnv[key];
  if (!v)
    throw new Error(
      `quests e2e: set ${key} (the local API's value) in the env or services/api/.env`,
    );
  return v;
};

// Values the spec reads too: workers inherit the runner's env.
process.env['QUESTS_E2E_DB_URL'] ||= 'postgres://degen:degen@127.0.0.1:5432/degen_quests_e2e';
process.env['E2E_INDEXER_DB_URL'] ||= 'postgres://degen:degen@127.0.0.1:5432/degen_indexer';
// TEST ONLY: a fresh badge minter key per run; the spec funds it from the faucet genesis key.
process.env['E2E_MINTER_MNEMONIC'] ||= LocalSigner.generateMnemonic();

export default defineConfig({
  testDir: './e2e',
  timeout: 300_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  webServer: {
    command: `pnpm exec tsx tools/dev.ts --preview --outDir .tmp/dist-e2e`,
    url: `http://localhost:${APP_PORTS.quests}/`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      DEGEN_ENV: 'local',
      SUPABASE_DB_URL: process.env['QUESTS_E2E_DB_URL'],
      SESSION_SECRET: shared('SESSION_SECRET'),
      INTERNAL_TOKEN: shared('INTERNAL_TOKEN'),
      BADGE_MINTER_MNEMONIC: process.env['E2E_MINTER_MNEMONIC'],
    },
  },
  use: {
    baseURL: `http://localhost:${APP_PORTS.quests}`,
    viewport: { width: 390, height: 844 },
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: process.env['CHROME_PATH'] ? { executablePath: process.env['CHROME_PATH'] } : {},
  },
});
