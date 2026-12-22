import { APP_URLS, BECH32, BRAND, ENDPOINTS } from '@degen/config';
import { describe, expect, it } from 'vitest';
import { netlifyHeaders, netlifyRedirects } from '../scripts/netlify.ts';
import { robotsTxt, sitemapXml } from '../scripts/seo.ts';
import { formatBlockTime, formatTps, splitBrandName } from '../src/sections/Hero.tsx';
import { TAGLINE, envForMode, pageMeta, renderHead } from '../src/meta.ts';

describe('meta', () => {
  it('maps Vite modes to networks', () => {
    expect(envForMode('production')).toBe('testnet');
    expect(envForMode('devnet')).toBe('devnet');
    expect(envForMode('development')).toBe('local');
  });

  it('subtitle is at most 20 words and names the address prefix', () => {
    expect(TAGLINE.split(/\s+/).length).toBeLessThanOrEqual(20);
    expect(TAGLINE).toContain(`${BECH32.accAddr}1`);
  });

  it('OG and twitter tags use absolute URLs of the right network', () => {
    const m = pageMeta('/status/', 'production');
    const base = APP_URLS.testnet.hub.replace(/\/$/, '');
    expect(m.url).toBe(`${base}/status/`);
    expect(m.image).toBe(`${base}/og.png`);
    const head = renderHead(m);
    expect(head).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(head).toContain(`<meta property="og:image" content="${base}/og.png" />`);
    expect(head).toContain(`<link rel="canonical" href="${base}/status/" />`);
    expect(head).toContain(BRAND.name);
  });

  it('sets the last word of the network name lighter in the hero', () => {
    expect(splitBrandName('MAW Chain')).toEqual(['MAW', 'Chain']);
    expect(splitBrandName('Some Long Chain')).toEqual(['Some Long', 'Chain']);
    expect(splitBrandName('MAW')).toEqual(['MAW', '']);
    expect(splitBrandName(BRAND.name).join(' ').trim()).toBe(BRAND.name.trim());
  });

  it('escapes text that lands in attributes', () => {
    const head = renderHead({ ...pageMeta('/', 'production'), title: '"><script>x</script>' });
    expect(head).not.toContain('<script>');
    expect(head).toContain('&quot;&gt;&lt;script&gt;');
  });
});

describe('netlify', () => {
  it('proxies peers.json to the RPC proxy without forcing (a snapshot wins)', () => {
    const r = netlifyRedirects('testnet');
    expect(r).toContain(`/peers.json ${ENDPOINTS.testnet.rpc}/peers.json 200\n`);
    expect(r).toContain(`/devnet/peers.json ${ENDPOINTS.devnet.rpc}/peers.json 200\n`);
    expect(r).not.toContain('200!');
    expect(netlifyRedirects('local')).not.toContain('peers.json');
  });

  it('sends the CSP and refuses framing (P19 finding 001)', () => {
    const h = netlifyHeaders('testnet', ['sha256-abc=']);
    expect(h).toMatch(
      /^\/\*\n {2}Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-abc='/m,
    );
    expect(h).toContain("frame-ancestors 'none'");
    expect(h).toContain(`connect-src 'self' ${new URL(ENDPOINTS.testnet.rpc).origin}`);
    expect(h).toContain('X-Frame-Options: DENY');
  });

  it('serves the manifests with CORS', () => {
    const h = netlifyHeaders('testnet');
    expect(h).toMatch(/\/chain-info\.json\n\s+Access-Control-Allow-Origin: \*/);
    expect(h).toMatch(/\/peers\.json\n\s+Access-Control-Allow-Origin: \*/);
  });
});

describe('robots and sitemap', () => {
  it('point at the network the build targets', () => {
    const base = APP_URLS.testnet.hub.replace(/\/$/, '');
    expect(robotsTxt('testnet')).toContain(`Sitemap: ${base}/sitemap.xml`);
    const xml = sitemapXml('testnet');
    expect(xml).toContain(`<loc>${base}/</loc>`);
    expect(xml).toContain(`<loc>${base}/status/</loc>`);
    expect(xml).toContain(`<loc>${base}/brand/</loc>`);
  });
});

describe('hero numbers', () => {
  it('formats block time and TPS without float noise', () => {
    expect(formatBlockTime(812.4)).toBe('812 ms');
    expect(formatBlockTime(1040)).toBe('1.04 s');
    expect(formatBlockTime(999.6)).toBe('1.00 s');
    expect(formatBlockTime(0)).toBe('—');
    expect(formatTps(2.06)).toBe('2.1');
    expect(formatTps(3)).toBe('3');
    expect(formatTps(-1)).toBe('—');
  });
});
