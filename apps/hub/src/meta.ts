/**
 * Page metadata of the hub: title, description, canonical and OG / twitter:card with absolute URLs
 * (P16 §1). Used by the Vite HTML transform and checked by tests. Network values come from
 * `@degen/config` only.
 */
import { APP_URLS, BECH32, BRAND, parseEnv, type DegenEnv } from '@degen/config';

export interface PageMeta {
  title: string;
  description: string;
  url: string;
  image: string;
  imageAlt: string;
}

/** Vite mode → network env, the same rule as `getEnv()` in @degen/config. */
export function envForMode(mode: string): DegenEnv {
  return parseEnv(mode) ?? (mode === 'production' ? 'testnet' : 'local');
}

/** Hero subtitle (≤ 20 words, 03 §9). */
export const TAGLINE = `A chain built for the trenches. Sub-second blocks. Your own address: ${BECH32.accAddr}1…`;

const HOME = { title: `${BRAND.name} — the testnet for trenchers`, description: TAGLINE };

const PAGES: Record<string, { title: string; description: string }> = {
  '/': HOME,
  '/status/': {
    title: `Status · ${BRAND.name}`,
    description: `Live health of ${BRAND.name} RPC, indexer, faucet and bridge, plus incident history.`,
  },
  '/brand/': {
    title: `Brand kit · ${BRAND.name}`,
    description: `Marks, wordmark, app insignia, colors and fonts of ${BRAND.name}. Download the kit.`,
  },
};

export function pageMeta(page: string, mode: string): PageMeta {
  const base = APP_URLS[envForMode(mode)].hub.replace(/\/$/, '');
  const p = PAGES[page] ?? HOME;
  return {
    ...p,
    url: `${base}${page}`,
    image: `${base}/og.png`,
    imageAlt: `${BRAND.name}: ${TAGLINE}`,
  };
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function renderHead(m: PageMeta): string {
  return [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}" />`,
    `<link rel="canonical" href="${esc(m.url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${esc(BRAND.name)}" />`,
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:url" content="${esc(m.url)}" />`,
    `<meta property="og:image" content="${esc(m.image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${esc(m.imageAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(m.title)}" />`,
    `<meta name="twitter:description" content="${esc(m.description)}" />`,
    `<meta name="twitter:image" content="${esc(m.image)}" />`,
  ].join('\n    ');
}
