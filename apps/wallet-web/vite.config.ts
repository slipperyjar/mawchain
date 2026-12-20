import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { APP_PORTS } from '@degen/config';
import { degenUi } from '@degen/ui/vite';

/**
 * Web wallet (P08 §4). `pnpm dev --filter @degen/wallet-web` → http://localhost:3001.
 * The Vite mode picks the network: `--mode testnet|devnet`, or `development` for the localnet
 * (Vite reserves the name `local`), see @degen/config getEnv.
 */
export default defineConfig({
  plugins: [react(), tailwindcss(), degenUi({ density: 'comfort' })],
  publicDir: fileURLToPath(new URL('./public', import.meta.url)),
  server: { port: APP_PORTS.wallet, strictPort: true },
  preview: { port: APP_PORTS.wallet, strictPort: true },
  build: {
    target: 'es2022',
    sourcemap: false,
    // The SDK's protobuf registry (cosmjs-types + chain types) dominates the main chunk.
    chunkSizeWarningLimit: 1200,
  },
});
