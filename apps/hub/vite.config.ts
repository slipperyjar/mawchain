import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { APP_PORTS } from '@degen/config';
import { pageMeta, renderHead } from './src/meta.ts';
import { degenUi } from '@degen/ui/vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const BRAND = here('../../brand');
const FONT_LICENSES = here('../../packages/ui/fonts/LICENSES.txt');

const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/**
 * Brand files from the repo `brand/` folder (P07): `export/*` at the site root (favicons, manifest,
 * OG fallback) and the whole kit under `/brand-kit/` for the /brand page. Served by the dev server,
 * emitted into the bundle on build — no copies in git.
 */
function brandAssets(): Plugin {
  const files = () =>
    walk(BRAND)
      .filter((p) => extname(p) !== '.md')
      .flatMap((abs) => {
        const rel = relative(BRAND, abs).split('\\').join('/');
        const out = [`brand-kit/${rel}`];
        if (rel.startsWith('export/')) out.push(rel.slice('export/'.length));
        return out.map((fileName) => ({ fileName, abs }));
      })
      .concat([{ fileName: 'brand-kit/LICENSES.txt', abs: FONT_LICENSES }]);
  let ssr = false;
  return {
    name: 'hub-brand-assets',
    configResolved(cfg) {
      ssr = Boolean(cfg.build.ssr);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0] ?? '').replace(/^\//, '');
        const hit = files().find((f) => f.fileName === path);
        if (!hit) return next();
        res.setHeader('content-type', MIME[extname(hit.abs)] ?? 'application/octet-stream');
        res.end(readFileSync(hit.abs));
      });
    },
    generateBundle() {
      if (ssr) return;
      for (const f of files()) {
        this.emitFile({ type: 'asset', fileName: f.fileName, source: readFileSync(f.abs) });
      }
    },
  };
}

/** `<!--head-->` in each HTML page → title, description, canonical, OG and twitter:card (absolute URLs). */
function hubHead(): Plugin {
  let mode = 'development';
  return {
    name: 'hub-head',
    configResolved(cfg) {
      mode = cfg.mode;
    },
    transformIndexHtml(html, ctx) {
      const page = ctx.path.replace(/index\.html$/, '') || '/';
      return html.replace('<!--head-->', renderHead(pageMeta(page, mode)));
    },
  };
}

/** Hub (P16): three prerendered pages — `/`, `/status/`, `/brand/` (scripts/prerender.ts). */
export default defineConfig({
  plugins: [react(), tailwindcss(), degenUi({ density: 'comfort' }), brandAssets(), hubHead()],
  server: { port: APP_PORTS.hub, strictPort: true },
  preview: { port: APP_PORTS.hub, strictPort: true },
  build: {
    target: 'es2022',
    // react-dom + motion + floating-ui come from @degen/ui (~165 kB gzip); wallet code is lazy.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        home: here('index.html'),
        status: here('status/index.html'),
        brand: here('brand/index.html'),
      },
    },
  },
  ssr: { noExternal: true },
  worker: { format: 'es' },
});
