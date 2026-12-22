import { fileURLToPath } from 'node:url';
import { APP_PORTS, BRAND } from '@degen/config';
import { degenUi, securityHeaders } from '@degen/ui/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Connect, type Plugin } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** `/embed/:ta` → `embed.html` in dev and preview, like the Netlify rewrite (netlify.toml). */
export function embedRewrite(): Plugin {
  const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
    if (req.url && /^\/embed\/[^/?#]+\/?(\?.*)?$/.test(req.url)) {
      const q = req.url.indexOf('?');
      req.url = `/embed.html${q >= 0 ? req.url.slice(q) : ''}`;
    }
    next();
  };
  return {
    name: 'screener-embed-rewrite',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

/** `%BRAND_SHORT%` in the HTML entries → the public short name from chain.json. */
function brandHtml(): Plugin {
  return {
    name: 'screener-brand-html',
    transformIndexHtml: (html) => html.replaceAll('%BRAND_SHORT%', BRAND.short),
  };
}

/**
 * Two entries (P12 §3): the app (`index.html`) and the embeddable chart (`embed.html`). The embed
 * imports only the API/WS clients and the chart, so its chunk stays small; Netlify serves it for
 * `/embed/*` (netlify.toml). Mode picks the network: `vite` → local, `vite build` → testnet.
 */
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    brandHtml(),
    degenUi({ density: 'dense', theme: 'ink' }),
    securityHeaders('screener'),
    embedRewrite(),
  ],
  // favicons, manifest and the default OG card are the shared brand export (P07)
  publicDir: here('../../brand/export'),
  server: { port: APP_PORTS.screener, strictPort: true },
  preview: { port: APP_PORTS.screener, strictPort: true },
  build: {
    target: 'es2022',
    sourcemap: true,
    // The main chunk carries the SDK tx/wallet stack that DegenProvider imports up front (cosmjs
    // types, ~360 kB gzip); the chart (lightweight-charts) and every page load lazily, and the
    // embed entry never loads the main chunk (README, bundle notes).
    chunkSizeWarningLimit: 2100,
    rollupOptions: {
      input: { main: here('./index.html'), embed: here('./embed.html') },
    },
  },
});
