import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { degenUi } from '../src/vite/plugin.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

/** Demo token page for the UI kit (P07 DoD). `pnpm --filter @degen/ui demo` → http://localhost:6007 */
export default defineConfig({
  root,
  base: './',
  publicDir: fileURLToPath(new URL('../../../brand/export', import.meta.url)),
  plugins: [react(), tailwindcss(), degenUi({ density: 'comfort' })],
  server: { port: 6007, strictPort: true },
  preview: { port: 6007, strictPort: true },
  build: {
    outDir: fileURLToPath(new URL('../dist/demo', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    // react-dom + motion + floating-ui are ~165 kB gzip together; the chart is split out lazily.
    chunkSizeWarningLimit: 600,
  },
});
