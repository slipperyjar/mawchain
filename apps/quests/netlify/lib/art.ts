/**
 * Badge art and NFT metadata, served by the functions so they always match the `badges` row:
 * a ribbon bar (the Quests insignia, 03 §4) with stripes derived from the badge id, in the
 * "Trench Ops" palette. Titles are escaped for XML; nothing from users reaches the SVG.
 */
import { createHash } from 'node:crypto';
import { BRAND } from '@degen/config';
import { COLORS } from '@degen/ui/tokens';
import { fill } from './catalog.ts';
import type { BadgeRow } from './badges.ts';

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const STRIPES = [
  COLORS.olive,
  COLORS.khaki,
  COLORS.bone,
  COLORS['line-strong'],
  COLORS.chem,
] as const;

/** Five stripes, the middle one always chemlight; widths and colors from the id hash. */
export function stripesOf(id: string): Array<{ color: string; width: number }> {
  const h = createHash('sha256').update(id).digest();
  const out: Array<{ color: string; width: number }> = [];
  for (let i = 0; i < 5; i++) {
    const color = i === 2 ? COLORS.chem : (STRIPES[(h[i] ?? 0) % 4] ?? COLORS.olive);
    out.push({ color, width: 2 + ((h[i + 5] ?? 0) % 3) });
  }
  return out;
}

export function badgeSvg(b: Pick<BadgeRow, 'id' | 'title' | 'symbol'>): string {
  const stripes = stripesOf(b.id);
  const total = stripes.reduce((n, s) => n + s.width, 0);
  let x = 96;
  const bar = stripes
    .map((s) => {
      const w = (s.width / total) * 320;
      const rect = `<rect x="${x.toFixed(1)}" y="168" width="${w.toFixed(1)}" height="120" fill="${s.color}"/>`;
      x += w;
      return rect;
    })
    .join('');
  const title = xml(fill(b.title).toUpperCase());
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">',
    `<rect width="512" height="512" fill="${COLORS['mud-950']}"/>`,
    `<path d="M24 24h440l24 24v440H48l-24-24z" fill="${COLORS['mud-850']}" stroke="${COLORS['line-strong']}" stroke-width="2"/>`,
    `<g stroke="${COLORS.bone}" stroke-width="6" fill="none">`,
    bar,
    `<rect x="96" y="168" width="320" height="120"/>`,
    `<path d="M136 340h240"/>`,
    '</g>',
    `<circle cx="256" cy="228" r="12" fill="${COLORS.bone}"/>`,
    `<text x="256" y="112" text-anchor="middle" font-family="Saira Stencil One, Impact, sans-serif" font-size="30" fill="${COLORS.bone}">${title}</text>`,
    `<text x="256" y="420" text-anchor="middle" font-family="Chivo Mono, monospace" font-size="18" letter-spacing="3" fill="${COLORS['bone-faint']}">[ ${xml(b.symbol)} · SOULBOUND · TESTNET ]</text>`,
    '</svg>',
  ].join('');
}

/** ERC-721-style metadata of every NFT of a badge collection (`placeholder_uri`). */
export function badgeMeta(
  b: Pick<BadgeRow, 'id' | 'title' | 'description' | 'symbol' | 'season_id'>,
  image: string,
) {
  return {
    name: fill(b.title),
    description: `${fill(b.description)} A non-transferable ${BRAND.name} testnet badge. No promised value.`,
    image,
    attributes: [
      { trait_type: 'Season', value: b.season_id },
      { trait_type: 'Badge', value: b.symbol },
      { trait_type: 'Transferable', value: 'No' },
    ],
  };
}
