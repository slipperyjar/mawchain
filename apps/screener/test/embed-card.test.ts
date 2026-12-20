import { describe, expect, it } from 'vitest';
import { links } from '@degen/sdk/links';
import { EMBED_DEFAULTS, embedUrl, iframeSnippet, parseEmbedUrl } from '../src/lib/embed';
import {
  injectMeta,
  metaTags,
  ogInputFor,
  parseOgPath,
  parseTokenPath,
  tokenMeta,
} from '../src/seo/card';
import { mergeCandle } from '../src/embed/useEmbedData';
import { taOf, token } from './fixtures';

const TA = taOf(1);

describe('embed link', () => {
  it('parses /embed/:ta with tf, mode and theme, falling back to defaults', () => {
    expect(parseEmbedUrl(`/embed/${TA}`, '?tf=1h&mode=mcap&theme=dark')).toEqual({
      ta: TA,
      tf: '1h',
      mode: 'mcap',
      theme: 'dark',
    });
    expect(parseEmbedUrl(`/embed/${TA}/`, '?tf=7m&mode=x')).toMatchObject({
      tf: EMBED_DEFAULTS.tf,
      mode: 'price',
    });
    expect(parseEmbedUrl(`/embed/${TA}`, '?theme=light').theme).toBe('light');
    expect(parseEmbedUrl(`/embed/${TA}`, '?theme=neon').theme).toBe('dark');
    expect(parseEmbedUrl('/embed/not-a-ta', '').ta).toBeNull();
    expect(parseEmbedUrl('/t/abc', '').ta).toBeNull();
  });

  it('builds the iframe code with escaped user text', () => {
    expect(embedUrl(TA, { tf: '1h' })).toBe(
      `${links().screener.embed(TA)}?tf=1h&mode=price&theme=dark`,
    );
    expect(embedUrl(TA, { theme: 'light' })).toBe(
      `${links().screener.embed(TA)}?tf=15m&mode=price&theme=light`,
    );
    const html = iframeSnippet(TA, '"><script>x</script>', { height: 320 });
    expect(html).toContain('height="320"');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&quot;&gt;&lt;script&gt;');
  });

  it('merges live candles: replace last, append newer, ignore older', () => {
    const c = (t: number, close: string) => ({ t, o: '1', h: '1', l: '1', c: close, v: '0', n: 1 });
    const list = [c(1, '1'), c(2, '2')];
    expect(mergeCandle(list, c(2, '3')).map((x) => x.c)).toEqual(['1', '3']);
    expect(mergeCandle(list, c(3, '4'))).toHaveLength(3);
    expect(mergeCandle(list, c(0, '9'))).toBe(list);
  });
});

describe('social card and meta', () => {
  it('reads OG and token paths and ignores anything else', () => {
    expect(parseOgPath(`/og/${TA}.png`)).toBe(TA);
    expect(parseOgPath(`/og/${TA}`)).toBe(TA);
    expect(parseOgPath('/og/evil.png')).toBeNull();
    expect(parseTokenPath(`/t/${TA}`)).toBe(TA);
    expect(parseTokenPath(`/t/${TA}/x`)).toBeNull();
  });

  it('feeds the OG renderer symbol, price, change and a spark from candle closes', () => {
    const t = token(
      1,
      { name: 'Mud‮ Coin', symbol: 'MUD' },
      {
        change: { m5: '0', h1: '0', h6: '0', h24: '-12.34' },
      },
    );
    const candles = [1, 2, 3].map((i) => ({
      t: i,
      o: '1',
      h: '1',
      l: '1',
      c: `0.0${i}`,
      v: '0',
      n: 1,
    }));
    const og = ogInputFor(t, candles);
    expect(og.title).toBe('Mud Coin');
    expect(og.insignia).toBe('screener');
    expect(og.tag).toBe('ON CURVE');
    expect(og.stats?.map((s) => s.label)).toEqual(['Price', '24h', 'MCap', 'Liquidity']);
    expect(og.stats?.[1]?.value).toBe('−12.3%');
    expect(og.spark).toEqual(['0.01', '0.02', '0.03']);
    expect(ogInputFor(t, []).spark).toBeNull();
  });

  it('injects escaped meta tags into the SPA shell', () => {
    const t = token(1, { name: '<b>Bad</b>', symbol: 'A"B' });
    const m = tokenMeta(t, 'https://screener.mawchain.com');
    expect(m.image).toBe(`https://screener.mawchain.com/og/${TA}.png`);
    const html =
      '<html><head><title>Degen Screener</title>\n<meta name="description" content="x" />\n</head><body></body></html>';
    const out = injectMeta(html, m);
    expect(out).toContain('<title>A&quot;B ');
    expect(out).toContain('property="og:image"');
    expect(out).toContain('summary_large_image');
    expect(out).not.toContain('<b>Bad</b>');
    expect(out.match(/name="description"/g)).toHaveLength(1);
    expect(metaTags(m)).toContain('rel="canonical"');
    expect(injectMeta('<html>no head', m)).toBe('<html>no head');
  });
});
