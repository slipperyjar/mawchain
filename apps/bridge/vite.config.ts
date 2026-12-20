import { fileURLToPath } from 'node:url';
import { APP_PORTS } from '@degen/config';
import { degenUi, securityHeaders } from '@degen/ui/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Degen Bridge (P14). `pnpm --filter @degen/bridge dev` → http://localhost:3006 (00 §6).
 * `vite` (development) runs against the localnet and the local EVM / Solana nodes of the bridge
 * stand; `vite build` (production) targets the testnet; `--mode devnet` picks the devnet.
 */
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../brand/export', import.meta.url)),
  plugins: [react(), tailwindcss(), degenUi({ density: 'comfort' }), securityHeaders('bridge')],
  server: { port: APP_PORTS.bridge, strictPort: true },
  preview: { port: APP_PORTS.bridge, strictPort: true },
  build: {
    target: 'es2022',
    // The entry chunk is mostly @degen/sdk (CosmJS signing, protobuf registry) plus viem and
    // @solana/kit for the external networks. The limit sits just above today's size.
    chunkSizeWarningLimit: 3000,
  },
});
