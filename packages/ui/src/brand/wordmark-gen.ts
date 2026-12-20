/**
 * Wordmark generator: sets `chain.json → brand.short` in Geist SemiBold (03 §11) and returns the
 * outlines as one SVG path (no font needed at runtime). Node-only (reads the font file); used by
 * `pnpm brand:build` and by the sync test. Deterministic for a given font file and text.
 */
import opentype from 'opentype.js';

/** Font file (in packages/ui/fonts) and tracking of the wordmark. */
export const WORDMARK_FONT = 'geist-sans-latin-600-normal.woff';
export const WORDMARK_TRACKING = -0.02;

export interface WordmarkData {
  text: string;
  /** `0 0 W H` in font units scaled to `size` */
  viewBox: string;
  width: number;
  height: number;
  d: string;
}

const round = (n: number) => Math.round(n * 100) / 100;
const num = (n: number | undefined) => String(round(n ?? 0));

function serialize(path: opentype.Path): string {
  let d = '';
  for (const c of path.commands) {
    if (c.type === 'M' || c.type === 'L') d += `${c.type}${num(c.x)} ${num(c.y)}`;
    else if (c.type === 'Q') d += `Q${num(c.x1)} ${num(c.y1)} ${num(c.x)} ${num(c.y)}`;
    else if (c.type === 'C')
      d += `C${num(c.x1)} ${num(c.y1)} ${num(c.x2)} ${num(c.y2)} ${num(c.x)} ${num(c.y)}`;
    else if (c.type === 'Z') d += 'Z';
  }
  return d;
}

export function buildWordmark(
  font: ArrayBuffer,
  text: string,
  opts: { size?: number; tracking?: number } = {},
): WordmarkData {
  const size = opts.size ?? 100;
  const tracking = (opts.tracking ?? WORDMARK_TRACKING) * size;
  const f = opentype.parse(font);
  const glyphs = f.stringToGlyphs(text);
  const scale = size / f.unitsPerEm;
  // First pass: lay out glyph paths at baseline y = size and measure the union bbox.
  let x = 0;
  const placed: Array<{ glyph: opentype.Glyph; x: number }> = [];
  glyphs.forEach((glyph, i) => {
    placed.push({ glyph, x });
    const next = glyphs[i + 1];
    const kern = next ? f.getKerningValue(glyph, next) : 0;
    x += ((glyph.advanceWidth ?? 0) + kern) * scale + tracking;
  });
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const p of placed) {
    const bb = p.glyph.getPath(p.x, size, size).getBoundingBox();
    if (bb.x1 === bb.x2) continue; // spaces
    x1 = Math.min(x1, bb.x1);
    y1 = Math.min(y1, bb.y1);
    x2 = Math.max(x2, bb.x2);
    y2 = Math.max(y2, bb.y2);
  }
  if (!Number.isFinite(x1)) throw new Error(`wordmark: "${text}" has no visible glyphs`);
  // Own serializer: opentype.js 2.0 `toPathData` emits NaN for tiny fractions (exponent strings).
  const d = placed.map((p) => serialize(p.glyph.getPath(p.x - x1, size - y1, size))).join('');
  const width = round(x2 - x1);
  const height = round(y2 - y1);
  return { text, viewBox: `0 0 ${width} ${height}`, width, height, d };
}

/** Text that goes into the wordmark: brand.short, uppercase (03 §11). */
export function wordmarkText(short: string): string {
  return short.trim().toUpperCase();
}
