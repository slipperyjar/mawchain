import { fileURLToPath } from 'node:url';
import { APP_PORTS, BRAND } from '@degen/config';
import { degenUi, securityHeaders } from '@degen/ui/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Brand name in index.html comes from chain.json (rebrand = codegen), never hardcoded. */
function brandHtml(): Plugin {
  return {
    name: 'nft-brand-html',
    transformIndexHtml: (html) => html.replaceAll('%BRAND_SHORT%', BRAND.short),
  };
}

/**
 * Degen Market (P15). Port from @degen/config (00 §6); the network follows the Vite mode
 * (`vite` → local, `--mode devnet`, `vite build` → testnet), see @degen/config getEnv().
 */
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../brand/export', import.meta.url)),
  plugins: [
    react(),
    tailwindcss(),
    degenUi({ density: 'comfort' }),
    securityHeaders('nft'),
    brandHtml(),
  ],
  server: { port: APP_PORTS.nft, strictPort: true },
  preview: { port: APP_PORTS.nft, strictPort: true },
  build: {
    target: 'es2022',
    // The entry chunk is the SDK wallet stack (CosmJS registry, ~2.4 MB raw / ~500 kB gzip), the
    // same P05 follow-up as Pump and Swap; pages, the wizard and fflate are split out.
    chunkSizeWarningLimit: 2600,
  },
});
