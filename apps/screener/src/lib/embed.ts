/**
 * Embed parameters and the `<iframe>` snippet (P12 §3): `/embed/:ta?tf=15m&mode=mcap&theme=dark`.
 * Unknown values fall back to defaults so a hand-edited link still renders.
 */
import { BRAND } from '@degen/config';
import { isTA } from '@degen/sdk/address';
import { links } from '@degen/sdk/links';
import type { Timeframe, TokenAddress } from '@degen/types';

export const EMBED_TIMEFRAMES: readonly Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
export type EmbedMode = 'price' | 'mcap';
/** `dark` draws the ink look, `light` the glass look (03 §2); anything else falls back to dark. */
export type EmbedTheme = 'dark' | 'light';

export interface EmbedParams {
  ta: TokenAddress | null;
  tf: Timeframe;
  mode: EmbedMode;
  theme: EmbedTheme;
}

export const EMBED_DEFAULTS = { tf: '15m', mode: 'price', theme: 'dark' } as const;

/** Reads `/embed/:ta` and its query from a URL path and search string. */
export function parseEmbedUrl(pathname: string, search: string): EmbedParams {
  const m = /^\/embed\/([^/?#]+)\/?$/.exec(pathname);
  const raw = m?.[1] ? decodeURIComponent(m[1]) : '';
  const q = new URLSearchParams(search);
  const tf = q.get('tf') as Timeframe | null;
  const mode = q.get('mode');
  const theme = q.get('theme');
  return {
    ta: raw && isTA(raw) ? raw : null,
    tf: tf && EMBED_TIMEFRAMES.includes(tf) ? tf : EMBED_DEFAULTS.tf,
    mode: mode === 'mcap' ? 'mcap' : 'price',
    theme: theme === 'light' ? 'light' : 'dark',
  };
}

export function embedUrl(ta: TokenAddress, p: Partial<Omit<EmbedParams, 'ta'>> = {}): string {
  const q = new URLSearchParams();
  q.set('tf', p.tf ?? EMBED_DEFAULTS.tf);
  q.set('mode', p.mode ?? EMBED_DEFAULTS.mode);
  q.set('theme', p.theme ?? EMBED_DEFAULTS.theme);
  return `${links().screener.embed(ta)}?${q.toString()}`;
}

const attr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Copy-paste HTML for a project site. The title is escaped: symbols are user text. */
export function iframeSnippet(
  ta: TokenAddress,
  symbol: string,
  p: Partial<Omit<EmbedParams, 'ta'>> & { width?: string; height?: number } = {},
): string {
  const src = embedUrl(ta, p);
  const width = p.width ?? '100%';
  const height = p.height ?? 420;
  return `<iframe src="${attr(src)}" title="${attr(`${symbol} chart · ${BRAND.short} Screener`)}" width="${attr(width)}" height="${height}" style="border:0" loading="lazy" referrerpolicy="no-referrer"></iframe>`;
}
