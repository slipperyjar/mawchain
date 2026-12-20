import { fileURLToPath } from 'node:url';
import { APP_PORTS, BRAND } from '@degen/config';
import { degenUi, securityHeaders } from '@degen/ui/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Brand name in index.html comes from chain.json (rebrand = codegen), never hardcoded. */
function brandHtml(): Plugin {
  return {
    name: 'pump-brand-html',
    transformIndexHtml: (html) => html.replaceAll('%BRAND_SHORT%', BRAND.short),
  };
}

/**
 * Degen Pump (P11). Port from @degen/config (00 §6); the network follows the Vite mode
 * (`vite` → local, `--mode devnet`, `vite build` → testnet), see @degen/config getEnv().
 */
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../brand/export', import.meta.url)),
  plugins: [
    react(),
    tailwindcss(),
    degenUi({ density: 'comfort' }),
    securityHeaders('pump'),
    brandHtml(),
  ],
  server: { port: APP_PORTS.pump, strictPort: true },
  preview: { port: APP_PORTS.pump, strictPort: true },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // The entry chunk is the SDK wallet stack (CosmJS + cosmjs-types registry, ~2.4 MB raw,
    // ~500 kB gzip); routes and the chart are split out. Trimming the SDK registry is a P05
    // follow-up recorded in DECISIONS.md, so the limit sits just above today's entry chunk.
    chunkSizeWarningLimit: 2600,
  },
});
