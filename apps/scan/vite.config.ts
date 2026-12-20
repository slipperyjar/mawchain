import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { APP_PORTS, BRAND } from '@degen/config';
import { COLORS } from '@degen/ui/tokens';
import { degenUi, securityHeaders } from '@degen/ui/vite';

/** Brand strings in index.html come from @degen/config, never from the HTML itself. */
function brandHtml(): Plugin {
  const name = `${BRAND.short} Scan`;
  return {
    name: 'degen-scan-brand',
    transformIndexHtml: (html) =>
      html
        .replaceAll('%THEME_COLOR%', COLORS['mud-950'])
        .replaceAll('%APP_NAME%', name)
        .replaceAll(
          '%APP_DESCRIPTION%',
          `Explorer of the ${BRAND.name} testnet. Tokens have no value.`,
        ),
  };
}

/**
 * Degen Scan (P09). `pnpm dev --filter @degen/scan` → http://localhost:3008. The network follows the
 * Vite mode: `DEGEN_ENV=devnet vite build` (Netlify site env) or `vite build --mode devnet`; a plain
 * build targets testnet (@degen/config `getEnv`).
 */
export default defineConfig({
  mode: process.env.DEGEN_ENV || undefined,
  publicDir: fileURLToPath(new URL('../../brand/export', import.meta.url)),
  plugins: [
    react(),
    tailwindcss(),
    degenUi({ density: 'dense' }),
    securityHeaders('scan'),
    brandHtml(),
  ],
  server: { port: APP_PORTS.scan, strictPort: true },
  preview: { port: APP_PORTS.scan, strictPort: true },
  build: {
    target: 'es2022',
    // react-dom + router + query + the SDK registry; the chart stays out of this app.
    chunkSizeWarningLimit: 900,
  },
});
