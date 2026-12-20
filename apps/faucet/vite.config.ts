import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { APP_PORTS, BRAND, DENOM, ENDPOINTS } from '@degen/config';
import { COLORS } from '@degen/ui/tokens';
import { degenUi, securityHeaders } from '@degen/ui/vite';
import { netlifyRedirects } from './tools/redirects.ts';

/** Brand strings in index.html come from @degen/config, never from the HTML itself. */
function brandHtml(): Plugin {
  const name = `${BRAND.short} Faucet`;
  return {
    name: 'degen-faucet-brand',
    transformIndexHtml: (html) =>
      html
        .replaceAll('%THEME_COLOR%', COLORS['mud-950'])
        .replaceAll('%APP_NAME%', name)
        .replaceAll(
          '%APP_DESCRIPTION%',
          `Test ${DENOM.display} for the ${BRAND.name} testnet. Test ${DENOM.display} has no value.`,
        ),
  };
}

/** Faucet service on localnet (services/faucet, `PORT` default 8090); override for another port. */
const FAUCET_DEV_URL = process.env.FAUCET_DEV_URL || 'http://127.0.0.1:8090';

/**
 * Degen Faucet (P09). `pnpm --filter @degen/faucet dev` → http://localhost:3009.
 *
 * In dev the indexer API (`/v1`) and the faucet service (`/api`) are proxied onto the app's origin:
 * the session cookie set by `/v1/auth/verify` is then first-party for both (localnet serves the API
 * on 127.0.0.1, a different site than localhost). Production proxies `/api` through Netlify
 * (`tools/redirects.ts`) and talks to `api.<DOMAIN>` directly.
 */
export default defineConfig({
  mode: process.env.DEGEN_ENV || undefined,
  publicDir: fileURLToPath(new URL('../../brand/export', import.meta.url)),
  plugins: [
    react(),
    tailwindcss(),
    degenUi({ density: 'comfort' }),
    securityHeaders('faucet'),
    brandHtml(),
    netlifyRedirects(),
  ],
  server: {
    port: APP_PORTS.faucet,
    strictPort: true,
    proxy: {
      '/api': { target: FAUCET_DEV_URL },
      '/v1': { target: ENDPOINTS.local.api, ws: true },
    },
  },
  preview: { port: APP_PORTS.faucet, strictPort: true },
  build: {
    target: 'es2022',
    // react-dom + query + the SDK sign-in stack
    chunkSizeWarningLimit: 900,
  },
});
