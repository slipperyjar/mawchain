import { fileURLToPath } from 'node:url';
import { APP_PORTS } from '@degen/config';
import { degenUi, securityHeaders } from '@degen/ui/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Degen Swap (P10). `pnpm --filter @degen/swap dev` → http://localhost:3002 (00 §6).
 * `vite` (development) runs against the localnet; `vite build` (production) targets the testnet;
 * `--mode devnet` picks the devnet.
 */
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../brand/export', import.meta.url)),
  plugins: [react(), tailwindcss(), degenUi({ density: 'comfort' }), securityHeaders('swap')],
  server: { port: APP_PORTS.swap, strictPort: true },
  preview: { port: APP_PORTS.swap, strictPort: true },
  build: {
    target: 'es2022',
    // The entry chunk (~2.5 MB raw, ~510 KB gzip) is mostly @degen/sdk: CosmJS signing and the
    // protobuf registry. Pool screens and the chart load lazily; shrinking the SDK part needs SDK
    // changes (DECISIONS.md, P10). The limit sits just above today's size to catch regressions.
    chunkSizeWarningLimit: 2600,
  },
});
