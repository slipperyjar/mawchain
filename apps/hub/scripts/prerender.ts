/**
 * Build step after `vite build` + the SSR build (package.json `build`):
 * 1. renders `/`, `/status/`, `/brand/` to static HTML (LCP = DOM text, P16 §1);
 * 2. writes the OG card `og.png` (1200×630, `renderMawOg` from @degen/ui: fluted glass, the ripple mark);
 * 3. writes `brand-kit.zip` (the repo `brand/` folder + font licenses);
 * 4. writes Netlify `_redirects` and `_headers` (peers.json proxy, caching, security headers);
 * 5. writes `robots.txt` and `sitemap.xml` with absolute URLs of the target network.
 *
 *   tsx scripts/prerender.ts [--mode testnet|devnet|local]
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { zipSync } from 'fflate';
import { BRAND } from '@degen/config';
import { blockedInlineCode, inlineScriptHashes } from '@degen/config/headers';
import { renderMawOg } from '@degen/ui/og';
import { envForMode, TAGLINE } from '../src/meta.ts';
import { netlifyHeaders, netlifyRedirects } from './netlify.ts';
import { robotsTxt, sitemapXml } from './seo.ts';

const { values } = parseArgs({ options: { mode: { type: 'string', default: 'production' } } });
const env = envForMode(values.mode ?? 'production');
const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const ssrDir = join(root, 'dist-ssr');
const repo = join(root, '../..');

const ssrEntry = ['server.js', 'server.mjs'].map((f) => join(ssrDir, f)).find(existsSync);
if (!ssrEntry) throw new Error(`SSR bundle not found in ${ssrDir}: run vite build --ssr first`);
const { render, PAGES } = (await import(pathToFileURL(ssrEntry).href)) as {
  render: (p: string) => string;
  PAGES: Record<string, unknown>;
};

const scriptHashes = new Set<string>();
for (const page of Object.keys(PAGES)) {
  const file = join(
    dist,
    page === '/' ? 'index.html' : `${page.replace(/^\/|\/$/g, '')}/index.html`,
  );
  const html = readFileSync(file, 'utf8');
  if (!html.includes('<!--ssr-->')) throw new Error(`${file}: no <!--ssr--> marker`);
  const out = html.replace('<!--ssr-->', render(page));
  // The CSP blocks inline handlers; inline scripts are allowed by hash (P19 finding 001).
  const blocked = blockedInlineCode(out);
  if (blocked.length) throw new Error(`${file}: ${blocked.join(', ')} would be blocked by the CSP`);
  for (const h of inlineScriptHashes(out)) scriptHashes.add(h);
  writeFileSync(file, out);
  console.log(`prerendered ${page} → ${relative(root, file)}`);
}
rmSync(ssrDir, { recursive: true, force: true });

const og = await renderMawOg({
  title: BRAND.name,
  subtitle: TAGLINE,
  eyebrow: 'Testnet hub',
});
writeFileSync(join(dist, 'og.png'), og);
console.log(`og.png ${og.byteLength} bytes`);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const kit: Record<string, Uint8Array> = {};
const brandDir = join(repo, 'brand');
for (const f of walk(brandDir))
  kit[`${BRAND.short.toLowerCase()}-brand-kit/${relative(brandDir, f)}`] = readFileSync(f);
kit[`${BRAND.short.toLowerCase()}-brand-kit/LICENSES.txt`] = readFileSync(
  join(repo, 'packages/ui/fonts/LICENSES.txt'),
);
const zip = zipSync(kit, { level: 9, mtime: new Date('2026-01-01T00:00:00Z') });
writeFileSync(join(dist, 'brand-kit.zip'), zip);
console.log(`brand-kit.zip ${Object.keys(kit).length} files, ${zip.byteLength} bytes`);

writeFileSync(join(dist, '_redirects'), netlifyRedirects(env));
writeFileSync(join(dist, '_headers'), netlifyHeaders(env, [...scriptHashes].sort()));
writeFileSync(join(dist, 'robots.txt'), robotsTxt(env));
writeFileSync(join(dist, 'sitemap.xml'), sitemapXml(env));
console.log(`_redirects, _headers, robots.txt and sitemap.xml for ${env}`);
