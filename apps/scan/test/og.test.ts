import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toBech32 } from '@degen/sdk';
import {
  escapeAttr,
  injectMeta,
  ogImagePath,
  pageMeta,
  pageTarget,
  parseOgPath,
  readSiteName,
} from '../src/lib/og';
import ogMeta, { config as edgeConfig } from '../netlify/edge-functions/og-meta';

const HASH = 'AB'.repeat(32);
const ADDR = toBech32(new Uint8Array(20).fill(1));
const TA = toBech32(new Uint8Array(32).fill(2));
const HTML = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
  .replaceAll('%APP_NAME%', 'Degen Scan')
  .replaceAll('%APP_DESCRIPTION%', 'Explorer')
  .replaceAll('%THEME_COLOR%', 'black');

describe('pageTarget / parseOgPath', () => {
  it('recognizes the pages with their own card', () => {
    expect(pageTarget(`/tx/${HASH.toLowerCase()}`)).toEqual({ kind: 'tx', id: HASH });
    expect(pageTarget(`/address/${ADDR}`)).toEqual({ kind: 'address', id: ADDR });
    expect(pageTarget(`/token/${TA}/`)).toEqual({ kind: 'token', id: TA });
    expect(pageTarget('/blocks')).toBeNull();
    expect(pageTarget('/tx/nothex')).toBeNull();
    expect(pageTarget('/address/<script>')).toBeNull();
    expect(pageTarget(`/token/${TA}/extra`)).toBeNull();
  });

  it('round-trips image paths', () => {
    for (const t of [
      { kind: 'tx', id: HASH },
      { kind: 'address', id: ADDR },
      { kind: 'token', id: TA },
    ] as const) {
      expect(parseOgPath(ogImagePath(t))).toEqual(t);
    }
    expect(parseOgPath(`/og/tx/${HASH}`)).toEqual({ kind: 'tx', id: HASH });
    expect(parseOgPath(`/og/block/1.png`)).toBeNull();
    expect(parseOgPath(`/og/address/x".png`)).toBeNull();
  });
});

describe('injectMeta', () => {
  it('replaces the OG block and title with the entity meta', () => {
    const meta = pageMeta({ kind: 'tx', id: HASH }, readSiteName(HTML));
    const out = injectMeta(HTML, meta, 'https://scan.example', `https://scan.example/tx/${HASH}`);
    expect(out).toContain(`<title>Tx ABABABAB…ABABAB · Degen Scan</title>`);
    expect(out).toContain(
      `<meta property="og:image" content="https://scan.example/og/tx/${HASH}.png" />`,
    );
    expect(out).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(out).toContain('<meta property="og:site_name" content="Degen Scan" />');
    expect(out).toContain('Test tokens have no value.');
    expect(out).not.toContain('/og-default.png');
    expect(out.match(/<!-- og:start -->/g)).toHaveLength(1);
  });

  it('escapes every attribute value', () => {
    expect(escapeAttr(`"><script>&'`)).toBe('&quot;&gt;&lt;script&gt;&amp;&#39;');
    const out = injectMeta(
      HTML,
      { title: '"><b>x</b>', description: 'd', image: '/og/x.png' },
      'https://scan.example',
      'https://scan.example/?q="x"',
    );
    expect(out).not.toContain('"><b>');
    expect(out).toContain('content="https://scan.example/?q=&quot;x&quot;"');
  });

  it('leaves a page without an OG block alone', () => {
    const html = '<html><head><title>x</title></head></html>';
    expect(
      injectMeta(html, pageMeta({ kind: 'tx', id: HASH }, 'S'), 'https://a', 'https://a'),
    ).toBe(html);
  });
});

describe('edge function', () => {
  const next =
    (body: string, type = 'text/html; charset=utf-8') =>
    async () =>
      new Response(body, {
        headers: { 'content-type': type, 'content-length': String(body.length) },
      });

  it('declares the entity paths', () => {
    expect(edgeConfig.path).toEqual(['/tx/*', '/address/*', '/token/*']);
  });

  it('rewrites the HTML of an entity page', async () => {
    const res = await ogMeta(new Request(`https://scan.example/address/${ADDR}`), {
      next: next(HTML),
    });
    const body = await res.text();
    expect(body).toContain(`/og/address/${ADDR}.png`);
    expect(res.headers.get('content-length')).toBeNull();
  });

  it('passes through invalid ids and non-HTML responses', async () => {
    const bad = await ogMeta(new Request('https://scan.example/tx/zzz'), { next: next(HTML) });
    expect(await bad.text()).toBe(HTML);
    const asset = await ogMeta(new Request(`https://scan.example/tx/${HASH}`), {
      next: next('{}', 'application/json'),
    });
    expect(await asset.text()).toBe('{}');
  });
});
