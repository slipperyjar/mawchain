/**
 * Badge art and NFT metadata, served by the functions so they always match the `badges` row.
 * The art is a MAW glass tile (03 §4): the cyan field with fluted ribs and a soft light, a frosted
 * card, and a ribbon pill whose stripes come from the badge id, so every badge looks different
 * while staying in the brand. Titles are escaped for XML; nothing from users reaches the SVG.
 */
import { createHash } from 'node:crypto';
import { BRAND } from '@degen/config';
import { MAW_COLORS } from '@degen/ui/tokens';
import { fill } from './catalog.ts';
import type { BadgeRow } from './badges.ts';

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Stripe colours besides the ink middle stripe. */
const STRIPES = [
  MAW_COLORS['cyan-deep'],
  MAW_COLORS['cyan-hi'],
  MAW_COLORS.ice,
  MAW_COLORS['ink-dim'],
] as const;

/** Five stripes, the middle one always ink (the accent); widths and colours from the id hash. */
export function stripesOf(id: string): Array<{ color: string; width: number }> {
  const h = createHash('sha256').update(id).digest();
  const out: Array<{ color: string; width: number }> = [];
  for (let i = 0; i < 5; i++) {
    const color =
      i === 2 ? MAW_COLORS.ink : (STRIPES[(h[i] ?? 0) % STRIPES.length] ?? MAW_COLORS.cyan);
    out.push({ color, width: 2 + ((h[i + 5] ?? 0) % 3) });
  }
  return out;
}

const SANS = 'Geist, Inter, Helvetica, Arial, sans-serif';
const MONO = 'Geist Mono, ui-monospace, Menlo, monospace';

export function badgeSvg(b: Pick<BadgeRow, 'id' | 'title' | 'symbol'>): string {
  const stripes = stripesOf(b.id);
  const total = stripes.reduce((n, s) => n + s.width, 0);
  let x = 96;
  let dot = 256;
  const bar = stripes
    .map((s, i) => {
      const w = (s.width / total) * 320;
      if (i === 2) dot = x + w / 2;
      const rect = `<rect x="${x.toFixed(1)}" y="184" width="${w.toFixed(1)}" height="112" fill="${s.color}"/>`;
      x += w;
      return rect;
    })
    .join('');
  const title = xml(fill(b.title));
  const { page, ink, ice, white } = MAW_COLORS;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">',
    '<defs>',
    // fluted glass: a lit edge and a shaded edge every 28 px
    '<pattern id="ribs" width="28" height="512" patternUnits="userSpaceOnUse">',
    `<rect width="7" height="512" fill="${white}" fill-opacity="0.34"/>`,
    `<rect x="17" width="8" height="512" fill="${MAW_COLORS['cyan-deep']}" fill-opacity="0.28"/>`,
    '</pattern>',
    '<radialGradient id="light" cx="0.74" cy="0.2" r="0.62">',
    `<stop offset="0" stop-color="${white}" stop-opacity="0.85"/>`,
    `<stop offset="1" stop-color="${white}" stop-opacity="0"/>`,
    '</radialGradient>',
    '<clipPath id="ribbon"><rect x="96" y="184" width="320" height="112" rx="56"/></clipPath>',
    '</defs>',
    `<rect width="512" height="512" fill="${page}"/>`,
    '<rect width="512" height="512" fill="url(#ribs)"/>',
    '<rect width="512" height="512" fill="url(#light)"/>',
    `<rect x="32" y="32" width="448" height="448" rx="56" fill="${ice}" fill-opacity="0.62" stroke="${white}" stroke-opacity="0.85" stroke-width="2"/>`,
    `<g clip-path="url(#ribbon)">${bar}</g>`,
    `<rect x="96" y="184" width="320" height="112" rx="56" fill="none" stroke="${ink}" stroke-width="4"/>`,
    `<circle cx="${dot.toFixed(1)}" cy="240" r="12" fill="${ice}" stroke="${ink}" stroke-width="4"/>`,
    `<text x="256" y="128" text-anchor="middle" font-family="${SANS}" font-weight="600" font-size="32" letter-spacing="-0.6" fill="${ink}">${title}</text>`,
    `<text x="256" y="376" text-anchor="middle" font-family="${MONO}" font-size="16" letter-spacing="2.5" fill="${MAW_COLORS['ink-dim']}">${xml(b.symbol)} · SOULBOUND · TESTNET</text>`,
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
