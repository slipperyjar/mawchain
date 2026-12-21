/**
 * Build step after `vite build` + the SSR build (package.json `build`):
 * 1. renders every page to static HTML (the stamped name and all copy in the first response) and
 *    fails on anything the CSP would block (inline scripts, inline handlers, `javascript:` URLs);
 * 2. writes the OG card `og.png` (1200×630, `renderMawOg` from @degen/ui: fluted glass and the ripple mark);
 * 3. writes `_headers` (CSP and caching for Workers Static Assets), `robots.txt`, `sitemap.xml`.
 *
 *   tsx scripts/prerender.ts [--mode testnet|devnet|development]
 * The public origin is the Worker's `SITE_URL` from wrangler.jsonc for a build of the network it runs
 * on (scripts/site-url.ts); WAITLIST_SITE_URL overrides it.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { BRAND } from '@degen/config';
import { renderMawOg } from '@degen/ui/og';
import { envForMode, siteOrigin, TAGLINE } from '../src/meta.ts';
import { PREFIX } from '../src/content/chain.ts';
import { assetHeaders, checkBuiltHtml, robotsTxt, sitemapXml } from './headers.ts';
import { buildSiteUrl } from './site-url.ts';

const { values } = parseArgs({ options: { mode: { type: 'string', default: 'production' } } });
const env = envForMode(values.mode ?? 'production');
const origin = siteOrigin(env, buildSiteUrl(env, process.env['WAITLIST_SITE_URL']));
const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const ssrDir = join(root, 'dist-ssr');

const ssrEntry = ['server.js', 'server.mjs'].map((f) => join(ssrDir, f)).find(existsSync);
if (!ssrEntry) throw new Error(`SSR bundle not found in ${ssrDir}: run vite build --ssr first`);
const { render, PAGES } = (await import(pathToFileURL(ssrEntry).href)) as {
  render: (p: string) => string;
  PAGES: Record<string, unknown>;
};

function fileFor(page: string): string {
  if (page === '/') return 'index.html';
  if (page.endsWith('.html')) return page.slice(1);
  return `${page.replace(/^\/|\/$/g, '')}/index.html`;
}

for (const page of Object.keys(PAGES)) {
  const file = join(dist, fileFor(page));
  const html = readFileSync(file, 'utf8');
  if (!html.includes('<!--ssr-->')) throw new Error(`${file}: no <!--ssr--> marker`);
  const out = html.replace('<!--ssr-->', render(page));
  const blocked = checkBuiltHtml(out);
  if (blocked.length) throw new Error(`${file}: the CSP would block ${blocked.join(', ')}`);
  writeFileSync(file, out);
  console.log(`prerendered ${page} → ${relative(root, file)}`);
}
rmSync(ssrDir, { recursive: true, force: true });

const og = await renderMawOg({
  title: BRAND.name,
  subtitle: TAGLINE,
  eyebrow: 'Layer-1 chain · Waitlist open',
  stats: [
    { label: 'Finality', value: '≈ 1 s' },
    { label: 'Address', value: `${PREFIX}…` },
  ],
});
writeFileSync(join(dist, 'og.png'), og);
console.log(`og.png ${og.byteLength} bytes`);

writeFileSync(join(dist, '_headers'), assetHeaders());
writeFileSync(join(dist, 'robots.txt'), robotsTxt(origin));
writeFileSync(join(dist, 'sitemap.xml'), sitemapXml(origin));
console.log(`_headers, robots.txt and sitemap.xml for ${origin}`);
