/**
 * Every prerendered page: honesty chrome (03 §8, project rules), no third-party brands, no banned
 * words, no dead links, and the brand name from @degen/config.
 */
import { BRAND } from '@degen/config';
import { describe, expect, it } from 'vitest';
import { PAGES, render } from '../../src/server.tsx';
import { PAGES as META, pageMeta, renderHead } from '../../src/meta.ts';
import { CSP, assetHeaders, checkBuiltHtml, robotsTxt, sitemapXml } from '../../scripts/headers.ts';

const paths = Object.keys(PAGES) as Array<keyof typeof PAGES>;
const html = Object.fromEntries(paths.map((p) => [p, render(p)])) as Record<string, string>;
const text = (s: string) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

describe('prerendered pages', () => {
  it('covers every page of the meta table', () => {
    expect(paths.sort()).toEqual(Object.keys(META).sort());
  });

  it.each(paths)('%s carries the footer disclaimer and no TESTNET strip', (p) => {
    const t = text(html[p] ?? '');
    expect(t).toContain('Not financial advice.');
    expect(t).toContain('Nothing is for sale.');
    // no tasks or points any more: the words only appear to say so
    const said = t.toLowerCase().replace(/no (tasks and no )?points|no tasks/g, '');
    expect(said).not.toMatch(/\bpoints?\b|leaderboard|invite link|\btasks?\b/);
    expect(t).not.toContain('[ TESTNET ]');
    expect(html[p]).not.toContain('dg-testnet');
  });

  // The testnet is not announced yet: only the roadmap (its page and the home teaser) names it.
  it.each(paths)('%s names the testnet only inside the roadmap', (p) => {
    if (p === '/roadmap/') return;
    const body = (html[p] ?? '').replace(
      /<section[^>]*aria-labelledby="road-title"[^>]*>[\s\S]*?<\/section>/,
      '',
    );
    expect(text(body).toLowerCase()).not.toContain('testnet');
    const meta = META[p];
    expect(`${meta.title} ${meta.description}`.toLowerCase()).not.toContain('testnet');
  });

  it.each(paths)('%s names no third-party brands and no banned promises', (p) => {
    const t = text(html[p] ?? '').toLowerCase();
    for (const brand of ['phantom', 'pump.fun', 'axiom', 'dexscreener', 'magic eden', 'jupiter'])
      expect(t).not.toContain(brand);
    for (const word of [
      'revolutionary',
      '100x',
      'guaranteed',
      'free money',
      'risk-free',
      'to the moon',
    ])
      expect(t).not.toContain(word);
  });

  it.each(paths)('%s has no dead links and only known internal targets', (p) => {
    const hrefs = [...(html[p] ?? '').matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? '');
    const known = new Set(['/', '/waitlist/', '/chain/', '/ecosystem/', '/roadmap/', '/privacy/']);
    for (const h of hrefs) {
      expect(h).not.toBe('#');
      expect(h).not.toBe('');
      expect(h).not.toMatch(/^javascript:/i);
      if (h.startsWith('/')) expect(known.has(h.split('#')[0] ?? '')).toBe(true);
      if (h.startsWith('http')) expect(h).not.toContain('<');
    }
  });

  it('home stamps the brand name from chain.json as the h1 and sends visitors to the waitlist', () => {
    expect(html['/']).toMatch(new RegExp(`<h1[^>]*>.*${BRAND.name}`));
    expect(html['/']).toContain('href="/waitlist/"');
    expect(html['/']).not.toContain('id="enlist"');
  });

  it('the waitlist page carries the panel the X callback and invite links land on', () => {
    expect(html['/waitlist/']).toContain('id="enlist"');
  });

  it('the ecosystem page shows hosts as text, never as links to apps that are not live', () => {
    expect(html['/ecosystem/']).toContain(new URL(`https://wallet.${BRAND.domain}`).host);
    expect(html['/ecosystem/']).not.toContain(`href="https://wallet.${BRAND.domain}`);
  });
});

describe('meta and static files', () => {
  it('absolute canonical and OG URLs per page, escaped', () => {
    const m = pageMeta('/chain/', 'https://waitlist.example');
    expect(m.url).toBe('https://waitlist.example/chain/');
    expect(m.image).toBe('https://waitlist.example/og.png');
    const head = renderHead({ ...m, title: 'A "quoted" <title>' });
    expect(head).toContain('&quot;quoted&quot; &lt;title&gt;');
  });

  it('404 points its canonical at the home page and is noindex', () => {
    expect(pageMeta('/404.html', 'https://w.example').url).toBe('https://w.example/');
    expect(renderHead(pageMeta('/404.html', 'https://w.example'), { noindex: true })).toContain(
      'noindex',
    );
  });

  it('CSP allows only the site and Turnstile', () => {
    expect(CSP).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(CSP).toContain("frame-ancestors 'none'");
    expect(CSP).not.toContain('unsafe-eval');
    expect(CSP).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(CSP).toContain("connect-src 'self';");
  });

  it('_headers carries the P19 base headers and anti-framing', () => {
    const h = assetHeaders();
    expect(h).toContain('X-Content-Type-Options: nosniff');
    expect(h).toContain(
      'Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
    expect(h).toContain('X-Frame-Options: DENY');
    expect(h).toMatch(/^\/assets\/\*\n {2}Cache-Control: public, max-age=31536000, immutable$/m);
  });

  it('no page renders anything the CSP would block', () => {
    for (const p of paths) expect(checkBuiltHtml(html[p] ?? ''), p).toEqual([]);
    expect(checkBuiltHtml('<button onclick="x()">x</button><script>1</script>')).toHaveLength(2);
  });

  it('robots keeps crawlers off the API; sitemap lists the public pages', () => {
    expect(robotsTxt('https://w.example')).toContain('Disallow: /api/');
    const xml = sitemapXml('https://w.example');
    expect(xml).toContain('<loc>https://w.example/chain/</loc>');
    expect(xml).not.toContain('404');
  });
});
