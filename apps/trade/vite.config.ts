import { fileURLToPath } from 'node:url';
import { APP_PORTS, BRAND } from '@degen/config';
import { degenUi, securityHeaders } from '@degen/ui/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Brand name in index.html comes from chain.json (rebrand = codegen), never hardcoded. */
function brandHtml(): Plugin {
  return {
    name: 'trade-brand-html',
    transformIndexHtml: (html) => html.replaceAll('%BRAND_SHORT%', BRAND.short),
  };
}

/**
 * Degen Terminal (P13). Port from @degen/config (00 §6); the network follows the Vite mode
 * (`vite` → local, `--mode devnet`, `vite build` → testnet), see @degen/config getEnv().
 */
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../brand/export', import.meta.url)),
  plugins: [
    react(),
    tailwindcss(),
    degenUi({ density: 'dense', theme: 'ink' }),
    securityHeaders('trade'),
    brandHtml(),
  ],
  server: { port: APP_PORTS.trade, strictPort: true },
  preview: { port: APP_PORTS.trade, strictPort: true },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // The entry chunk carries the SDK signing stack (CosmJS registry, ~2.4 MB raw / ~500 kB gzip):
    // the terminal signs locally, so the stack is needed on the first trade anyway. Routes and the
    // chart are split out; trimming the registry is the P05 follow-up recorded in DECISIONS.md.
    chunkSizeWarningLimit: 2600,
  },
});
