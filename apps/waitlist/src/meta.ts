/**
 * Page metadata of the pre-launch site: title, description, canonical and OG / twitter:card with
 * absolute URLs. Used by the Vite HTML transform, the prerender script and tests. Every network
 * value comes from `@degen/config`; the origin is `APP_URLS[env].waitlist` unless the build passes
 * another one: the deployed Worker's `SITE_URL` (scripts/site-url.ts), e.g. the apex before launch.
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

/** Public origin of the site for a build, no trailing slash. */
export function siteOrigin(env: DegenEnv, override?: string | null): string {
  const raw = override?.trim() || APP_URLS[env].waitlist;
  const u = new URL(raw);
  return `${u.protocol}//${u.host}`;
}

/** Hero subtitle (≤ 20 words, 03 §9): what the chain is for, then the two proofs. */
export const TAGLINE =
  'A layer-1 for launching and trading coins. Trades settle in about a second. Same rules for every coin.';

export const PAGES = {
  '/': {
    title: `${BRAND.name} — the layer-1 for launching and trading coins`,
    description: `${TAGLINE} The waitlist is open.`,
  },
  '/waitlist/': {
    title: `Join the waitlist · ${BRAND.name}`,
    description: `Sign in with X, take the next spot in line and post your card. Early access follows the line.`,
  },
  '/chain/': {
    title: `The chain · ${BRAND.name}`,
    description: `How it works: coins, curves and pools built into the chain, trades final in about a second, ${BECH32.accAddr}1 addresses and the life of a coin.`,
  },
  '/ecosystem/': {
    title: `Ecosystem · ${BRAND.name}`,
    description: `Wallet, launchpad, swap, terminal, screener, bridge, NFT market, explorer, faucet and names: every app on one wallet.`,
  },
  '/roadmap/': {
    title: `Roadmap · ${BRAND.name}`,
    description: `12 phases in 4 stages from the first spec to mainnet, and which apps ship in each one.`,
  },
  '/privacy/': {
    title: `Privacy · ${BRAND.name}`,
    description: `What the waitlist stores, why, and how to delete your entry.`,
  },
  '/404.html': {
    title: `Page not found · ${BRAND.name}`,
    description: TAGLINE,
  },
} as const satisfies Record<string, { title: string; description: string }>;

export type PagePath = keyof typeof PAGES;

export function pageMeta(page: string, origin: string): PageMeta {
  const p = (PAGES as Record<string, { title: string; description: string }>)[page] ?? PAGES['/'];
  const path = page === '/404.html' ? '/' : page;
  return {
    ...p,
    url: `${origin}${path}`,
    image: `${origin}/og.png`,
    imageAlt: `${BRAND.name}: ${TAGLINE}`,
  };
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function renderHead(m: PageMeta, opts: { noindex?: boolean } = {}): string {
  return [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}" />`,
    `<link rel="canonical" href="${esc(m.url)}" />`,
    ...(opts.noindex ? ['<meta name="robots" content="noindex" />'] : []),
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
