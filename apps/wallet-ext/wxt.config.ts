import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';
import { EXTENSION_CSP, OPTIONAL_HOSTS, WALLET_NAME, hostPermissions } from './src/manifest.ts';

/** The extension version follows the SDK (P08 §5); a test keeps package.json in step. */
const sdk = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../packages/sdk/package.json', import.meta.url)), 'utf8'),
) as {
  version: string;
};

export default defineConfig({
  srcDir: '.',
  entrypointsDir: 'entrypoints',
  publicDir: 'public',
  outDir: '.output',
  modules: ['@wxt-dev/module-react'],
  imports: false,
  manifestVersion: 3,
  browser: 'chrome',
  manifest: {
    name: WALLET_NAME,
    short_name: WALLET_NAME,
    description:
      'Testnet wallet for the maw1 network: tokens, NFTs, names and dApp connections. Tokens have no value.',
    version: sdk.version,
    minimum_chrome_version: '116',
    permissions: ['storage', 'alarms'],
    host_permissions: hostPermissions(),
    optional_host_permissions: OPTIONAL_HOSTS,
    content_security_policy: { extension_pages: EXTENSION_CSP },
    icons: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
    action: { default_title: WALLET_NAME, default_icon: { 16: 'icon/16.png', 32: 'icon/32.png' } },
  },
  hooks: {
    // WXT takes the action title from popup.html's <title>; keep the product name instead.
    'build:manifestGenerated': (_wxt, manifest) => {
      if (manifest.action) manifest.action.default_title = WALLET_NAME;
    },
  },
  zip: { artifactTemplate: 'degen-wallet-{{version}}-{{browser}}.zip' },
  vite: () => ({
    plugins: [tailwindcss()],
    define: { __WALLET_VERSION__: JSON.stringify(sdk.version) },
    build: { target: 'es2022', chunkSizeWarningLimit: 3000 },
  }),
});
