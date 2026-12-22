/**
 * Social card of a token (P12 §5): the OG image input (symbol, price, change, mini chart) and the
 * `<meta>` tags injected into `/t/:ta` by the edge function. Pure: no I/O, all text cleaned and
 * escaped (token names and symbols are user input).
 */
import { BRAND, DENOM } from '@degen/config';
import { isTA } from '@degen/sdk/address';
import { formatChange, formatCompact, formatPrice } from '@degen/sdk/amount';
import { cleanText } from '@degen/sdk/core';
import type { Candle, TokenAddress, TokenWithStats } from '@degen/types';
import type { OgInput } from '@degen/ui/og';

const APP = `${BRAND.short} Screener`;

/** `/og/:ta` (the PNG is served at that path, with or without `.png`). */
export function parseOgPath(pathname: string): TokenAddress | null {
  const m = /^\/og\/([^/?#]+?)(?:\.png)?\/?$/.exec(pathname);
  const raw = m?.[1] ? decodeURIComponent(m[1]) : '';
  return raw && isTA(raw) ? raw : null;
}

/** `/t/:ta` of the app. */
export function parseTokenPath(pathname: string): TokenAddress | null {
  const m = /^\/t\/([^/?#]+)\/?$/.exec(pathname);
  const raw = m?.[1] ? decodeURIComponent(m[1]) : '';
  return raw && isTA(raw) ? raw : null;
}

function statusTag(t: TokenWithStats): string | null {
  if (t.status === 'curve') return 'ON CURVE';
  if (t.status === 'graduated') return 'GRADUATED';
  if (t.status === 'amm') return 'POOL';
  return null;
}

export function ogInputFor(t: TokenWithStats, candles: readonly Candle[] = []): OgInput {
  const symbol = cleanText(t.symbol, 12) || '???';
  const ch = formatChange(t.stats.change.h24);
  return {
    title: cleanText(t.name, 48) || symbol,
    subtitle: `$${symbol} · ${formatPrice(t.stats.priceQuote)} ${DENOM.display} · testnet, no value`,
    insignia: 'screener',
    tag: statusTag(t),
    seed: t.ta ?? t.denom,
    stats: [
      { label: 'Price', value: formatPrice(t.stats.priceQuote) },
      { label: '24h', value: ch.text },
      { label: 'MCap', value: formatCompact(t.stats.mcapQuote) },
      { label: 'Liquidity', value: formatCompact(t.stats.liquidityQuote) },
    ],
    spark: candles.length >= 2 ? candles.slice(-120).map((c) => c.c) : null,
  };
}

export interface PageMeta {
  title: string;
  description: string;
  url: string;
  image: string;
}

export function tokenMeta(t: TokenWithStats, origin: string): PageMeta {
  const symbol = cleanText(t.symbol, 12) || '???';
  const name = cleanText(t.name, 48) || symbol;
  const ta = t.ta ?? '';
  const ch = formatChange(t.stats.change.h24);
  return {
    title: `${symbol} ${formatPrice(t.stats.priceQuote)} ${DENOM.display} · ${APP}`,
    description: `${name} ($${symbol}) on ${BRAND.name} testnet: ${ch.text} in 24h, mcap ${formatCompact(t.stats.mcapQuote)} ${DENOM.display}. Live chart, trades, holders and risk flags. Tokens have no value.`,
    url: `${origin}/t/${encodeURIComponent(ta)}`,
    image: `${origin}/og/${encodeURIComponent(ta)}.png`,
  };
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function metaTags(m: PageMeta): string {
  const tags: Array<[string, string, string]> = [
    ['name', 'description', m.description],
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', APP],
    ['property', 'og:title', m.title],
    ['property', 'og:description', m.description],
    ['property', 'og:url', m.url],
    ['property', 'og:image', m.image],
    ['property', 'og:image:width', '1200'],
    ['property', 'og:image:height', '630'],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', m.title],
    ['name', 'twitter:description', m.description],
    ['name', 'twitter:image', m.image],
  ];
  return [
    ...tags.map(([k, n, v]) => `<meta ${k}="${n}" content="${esc(v)}" />`),
    `<link rel="canonical" href="${esc(m.url)}" />`,
  ].join('\n    ');
}

/** Puts the token title and tags into the SPA shell (replaces the default title/description). */
export function injectMeta(html: string, m: PageMeta): string {
  const head = html.indexOf('</head>');
  if (head < 0) return html;
  const cleaned = html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(m.title)}</title>`)
    .replace(/\s*<meta name="description"[^>]*>/, '');
  const at = cleaned.indexOf('</head>');
  return `${cleaned.slice(0, at)}    ${metaTags(m)}\n  ${cleaned.slice(at)}`;
}
