import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { APP_PORTS } from '@degen/config';
import { degenUi } from '@degen/ui/vite';
import { envForMode, pageMeta, renderHead, siteOrigin } from './src/meta.ts';
import { buildSiteUrl } from './scripts/site-url.ts';
import { waitlistApiDev } from './tools/api-dev.ts';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const BRAND_EXPORT = here('../../brand/export');

const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

/**
 * Favicons and the web manifest from the repo `brand/export` folder (P07) at the site root: served
 * by the dev server, emitted into the bundle on build. No copies in git.
 */
function brandAssets(): Plugin {
  const files = () => readdirSync(BRAND_EXPORT).filter((n) => n in MIME || extname(n) in MIME);
  let ssr = false;
  return {
    name: 'waitlist-brand-assets',
    configResolved(cfg) {
      ssr = Boolean(cfg.build.ssr);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0] ?? '').replace(/^\//, '');
        if (!files().includes(name)) return next();
        res.setHeader('content-type', MIME[extname(name)] ?? 'application/octet-stream');
        res.end(readFileSync(join(BRAND_EXPORT, name)));
      });
    },
    generateBundle() {
      if (ssr) return;
      for (const name of files()) {
        this.emitFile({
          type: 'asset',
          fileName: name,
          source: readFileSync(join(BRAND_EXPORT, name)),
        });
      }
    },
  };
}

/**
 * `<!--head-->` in each HTML page → title, description, canonical, OG and twitter:card, on the
 * origin the Worker serves (scripts/site-url.ts).
 */
function siteHead(): Plugin {
  let mode = 'development';
  return {
    name: 'waitlist-head',
    configResolved(cfg) {
      mode = cfg.mode;
    },
    transformIndexHtml(html, ctx) {
      const page = ctx.path.replace(/index\.html$/, '') || '/';
      const env = envForMode(mode);
      const origin = siteOrigin(env, buildSiteUrl(env, process.env.WAITLIST_SITE_URL));
      return html.replace(
        '<!--head-->',
        renderHead(pageMeta(page, origin), { noindex: page === '/404.html' }),
      );
    },
  };
}

/**
 * Pre-launch site: seven prerendered pages (scripts/prerender.ts) served by Workers Static Assets;
 * `/api/*` runs in the Worker (worker/index.ts), and in dev through tools/api-dev.ts.
 */
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    degenUi({ density: 'comfort' }),
    brandAssets(),
    siteHead(),
    waitlistApiDev({ port: APP_PORTS.waitlist }),
  ],
  server: { port: APP_PORTS.waitlist, strictPort: true },
  preview: { port: APP_PORTS.waitlist, strictPort: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        home: here('index.html'),
        waitlist: here('waitlist/index.html'),
        chain: here('chain/index.html'),
        ecosystem: here('ecosystem/index.html'),
        roadmap: here('roadmap/index.html'),
        privacy: here('privacy/index.html'),
        notfound: here('404.html'),
      },
    },
  },
  ssr: { noExternal: true },
});
