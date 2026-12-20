import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { APP_PORTS, APP_URLS, BRAND, CHAIN, parseEnv, type DegenEnv } from '@degen/config';
import { degenUi, securityHeaders } from '@degen/ui/vite';
import { defineConfig, type Plugin } from 'vite';

const EXPORT = fileURLToPath(new URL('../../brand/export/', import.meta.url));
const ICONS = ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png'];
const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

const envFor = (mode: string): DegenEnv =>
  parseEnv(mode) ?? (mode === 'production' ? 'testnet' : 'local');
const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Favicons from the repo brand kit; the SPA fallback for Netlify. */
function namesAssets(): Plugin {
  return {
    name: 'names-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = (req.url ?? '').split('?')[0]?.replace(/^\//, '') ?? '';
        if (!ICONS.includes(file)) return next();
        res.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream');
        res.end(readFileSync(join(EXPORT, file)));
      });
    },
    generateBundle() {
      for (const f of ICONS)
        this.emitFile({ type: 'asset', fileName: f, source: readFileSync(join(EXPORT, f)) });
      this.emitFile({ type: 'asset', fileName: '_redirects', source: '/*  /index.html  200\n' });
    },
  };
}

/** Title, description and OG tags with absolute URLs of the target network. */
function namesHead(): Plugin {
  let mode = 'development';
  return {
    name: 'names-head',
    configResolved(cfg) {
      mode = cfg.mode;
    },
    transformIndexHtml(html) {
      const base = APP_URLS[envFor(mode)].names.replace(/\/$/, '');
      const hub = APP_URLS[envFor(mode)].hub.replace(/\/$/, '');
      const title = `Names · ${BRAND.name}`;
      const description = `Claim a .${CHAIN.codename} name: shown instead of your address in every ${BRAND.name} app. Testnet.`;
      const head = [
        `<title>${esc(title)}</title>`,
        `<meta name="description" content="${esc(description)}" />`,
        `<link rel="canonical" href="${esc(base)}/" />`,
        `<meta property="og:type" content="website" />`,
        `<meta property="og:title" content="${esc(title)}" />`,
        `<meta property="og:description" content="${esc(description)}" />`,
        `<meta property="og:url" content="${esc(base)}/" />`,
        `<meta property="og:image" content="${esc(hub)}/og-default.png" />`,
        `<meta name="twitter:card" content="summary_large_image" />`,
      ].join('\n    ');
      return html.replace('<!--head-->', head);
    },
  };
}

/** Names (P16 §3): SPA on TanStack Router; all chain reads and writes through @degen/react. */
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    degenUi({ density: 'comfort' }),
    securityHeaders('names'),
    namesAssets(),
    namesHead(),
  ],
  server: { port: APP_PORTS.names, strictPort: true },
  preview: { port: APP_PORTS.names, strictPort: true },
  build: {
    target: 'es2022',
    // @degen/react pulls the full SDK (CosmJS signing) for registering and renewing.
    chunkSizeWarningLimit: 1600,
  },
});
