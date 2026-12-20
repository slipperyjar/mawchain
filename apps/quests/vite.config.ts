import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { APP_PORTS, BRAND, ENDPOINTS } from '@degen/config';
import { COLORS } from '@degen/ui/tokens';
import { degenUi, securityHeaders } from '@degen/ui/vite';

/** Brand strings in index.html come from @degen/config, never from the HTML itself. */
function brandHtml(): Plugin {
  const name = `${BRAND.short} Quests`;
  return {
    name: 'degen-quests-brand',
    transformIndexHtml: (html) =>
      html
        .replaceAll('%THEME_COLOR%', COLORS['mud-950'])
        .replaceAll('%APP_NAME%', name)
        .replaceAll(
          '%APP_DESCRIPTION%',
          `The ${BRAND.name} testnet campaign: quests, points, referrals and badges. Points have no promised value.`,
        ),
  };
}

/**
 * Degen Quests (P17). `pnpm --filter @degen/quests dev` (tools/dev.ts) → http://localhost:3010 with
 * the functions served in-process under `/api`. In dev the indexer API (`/v1`) is proxied onto the
 * app's origin too, so the session cookie set by `/v1/auth/verify` is first-party for both (the
 * local API runs on 127.0.0.1, a different site than localhost). On Netlify `/api/*` is the
 * function `netlify/functions/api.ts` and the app talks to `api.<DOMAIN>` directly.
 */
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../brand/export', import.meta.url)),
  plugins: [
    react(),
    tailwindcss(),
    degenUi({ density: 'comfort' }),
    securityHeaders('quests'),
    brandHtml(),
  ],
  server: {
    port: APP_PORTS.quests,
    strictPort: true,
    proxy: { '/v1': { target: ENDPOINTS.local.api, ws: true } },
  },
  preview: {
    port: APP_PORTS.quests,
    strictPort: true,
    proxy: { '/v1': { target: ENDPOINTS.local.api, ws: true } },
  },
  build: {
    target: 'es2022',
    // react-dom + router + query + the SDK sign-in stack
    chunkSizeWarningLimit: 1600,
  },
});
