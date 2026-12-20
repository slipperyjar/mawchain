/**
 * Link previews for Scan pages (P09 §1): which pages get their own OG card, the card's URL and the
 * meta tags injected into the SPA's `index.html` by the edge function (`netlify/edge-functions`).
 *
 * Dependency-free on purpose: the edge function runs on Deno and imports this file directly, so it
 * may not pull workspace packages. Values that come from the URL are validated by shape and every
 * attribute is escaped.
 */

export const OG_KINDS = ['tx', 'address', 'token'] as const;
export type OgKind = (typeof OG_KINDS)[number];

export interface OgTarget {
  kind: OgKind;
  id: string;
}

const HASH = /^[0-9A-Fa-f]{64}$/;
/** bech32: lowercase human-readable part, separator `1`, data in the bech32 charset. */
const BECH32 = /^[a-z]{1,20}1[02-9ac-hj-np-z]{38,90}$/;

function validId(kind: OgKind, id: string): string | null {
  if (kind === 'tx') return HASH.test(id) ? id.toUpperCase() : null;
  const lower = id.toLowerCase();
  return BECH32.test(lower) ? lower : null;
}

function isKind(s: string | undefined): s is OgKind {
  return (OG_KINDS as readonly string[]).includes(s ?? '');
}

/** The entity a Scan page shows, for pages with their own card (`/tx/…`, `/address/…`, `/token/…`). */
export function pageTarget(pathname: string): OgTarget | null {
  const m = /^\/(tx|address|token)\/([^/]+)\/?$/.exec(pathname);
  if (!m || !isKind(m[1]) || !m[2]) return null;
  const id = validId(m[1], decodeURIComponent(m[2]));
  return id ? { kind: m[1], id } : null;
}

/** Path of a card image: `/og/{kind}/{id}.png`. */
export function ogImagePath(t: OgTarget): string {
  return `/og/${t.kind}/${t.id}.png`;
}

/** Parses a card image path back (the Netlify Function's input). */
export function parseOgPath(pathname: string): OgTarget | null {
  const m = /^\/og\/(tx|address|token)\/([^/]+?)(?:\.png)?$/.exec(pathname);
  if (!m || !isKind(m[1]) || !m[2]) return null;
  const id = validId(m[1], m[2]);
  return id ? { kind: m[1], id } : null;
}

const shortId = (id: string) => (id.length > 16 ? `${id.slice(0, 8)}…${id.slice(-6)}` : id);

export interface PageMeta {
  title: string;
  description: string;
  image: string;
}

const LABEL: Record<OgKind, string> = { tx: 'Tx', address: 'Address', token: 'Token' };
const DESCRIPTION: Record<OgKind, string> = {
  tx: 'Transaction on the testnet in plain words: status, decoded messages, fee and events.',
  address: 'Address on the testnet: balance, tokens, NFTs, names and full activity.',
  token: 'Token on the testnet: registry data, curve progress, trades and holders.',
};

export function pageMeta(t: OgTarget, siteName: string): PageMeta {
  return {
    title: `${LABEL[t.kind]} ${shortId(t.id)} · ${siteName}`,
    description: `${DESCRIPTION[t.kind]} Test tokens have no value.`,
    image: ogImagePath(t),
  };
}

export function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const OG_BLOCK = /<!-- og:start -->[\s\S]*?<!-- og:end -->/;

/** `og:site_name` of the built page (the brand name comes from `chain.json` at build time). */
export function readSiteName(html: string, fallback = 'Scan'): string {
  const block = OG_BLOCK.exec(html)?.[0] ?? '';
  const m = /<meta property="og:site_name" content="([^"]*)"/.exec(block);
  return m?.[1] ? m[1].replace(/&amp;/g, '&') : fallback;
}

/**
 * Replaces the page's OG block and `<title>` with the entity's meta. `origin` makes the image URL
 * absolute (crawlers need it); `url` is the canonical page URL.
 */
export function injectMeta(html: string, meta: PageMeta, origin: string, url: string): string {
  if (!OG_BLOCK.test(html)) return html;
  const siteName = readSiteName(html);
  const image = `${origin}${meta.image}`;
  const tags = [
    ['property', 'og:site_name', siteName],
    ['property', 'og:type', 'website'],
    ['property', 'og:title', meta.title],
    ['property', 'og:description', meta.description],
    ['property', 'og:url', url],
    ['property', 'og:image', image],
    ['property', 'og:image:width', '1200'],
    ['property', 'og:image:height', '630'],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', meta.title],
    ['name', 'twitter:image', image],
  ]
    .map(([attr, key, value]) => `<meta ${attr}="${key}" content="${escapeAttr(value ?? '')}" />`)
    .join('\n    ');
  return html
    .replace(OG_BLOCK, () => `<!-- og:start -->\n    ${tags}\n    <!-- og:end -->`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeAttr(meta.title)}</title>`);
}
