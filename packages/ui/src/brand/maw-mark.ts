/**
 * The MAW mark (03 §11): two triangles, one pointing up and one pointing down, overlapping in the
 * middle, so together they read as an N, a bolt or an exchange of two sides. Units: a 200×200 box
 * centred on 0,0.
 *
 * The "ripple" around it is a set of rings at fixed distances from the mark. A ring at distance d
 * is the outer edge of the mark stroked with width 2d (round joins), so the rings follow the mark
 * closely and soften as they move out. They are drawn through an SVG mask: each ring paints a
 * light band 2d + w wide and erases 2d − w inside it.
 *
 * Pure strings, no DOM: the React component, the brand kit and the OG card all use it.
 */

import { MASK_OFF, MAW_COLORS, maskGrey } from '../tokens';

export { maskGrey };

export type Pt = readonly [number, number];

/** Upper-left triangle. */
export const MAW_UP: readonly Pt[] = [
  [-42.4, -80],
  [-89.6, 12],
  [6.4, 12],
];
/** Lower-right triangle: the upper one turned 180° about the centre. */
export const MAW_DOWN: readonly Pt[] = MAW_UP.map(([x, y]) => [-x, -y] as Pt);

export const MAW_VIEWBOX = '-100 -100 200 200';

const round = (v: number) => Math.round(v * 1000) / 1000;
const pathOf = (p: readonly Pt[]) => `M${p.map(([x, y]) => `${round(x)} ${round(y)}`).join('L')}Z`;

/** The two filled triangles as one SVG path (fill-rule nonzero). */
export const MAW_MARK_PATH = `${pathOf(MAW_UP)}${pathOf(MAW_DOWN)}`;

export interface RippleRing {
  /** distance from the mark, in mark units */
  d: number;
  /** ring opacity 0–1 (mask luminance) */
  o: number;
}

/**
 * Ring list: the first at `start`, then every `step`, fading linearly from `from` to `to`
 * opacity. Outermost first, the order the mask paints them in.
 */
export function rippleRings(opts: {
  count: number;
  start?: number;
  step?: number;
  from?: number;
  to?: number;
}): RippleRing[] {
  const { count, start = 10, step = 12, from = 1, to = 0.15 } = opts;
  const rings = Array.from({ length: count }, (_, i) => ({
    d: round(start + i * step),
    o: round(count === 1 ? from : from + ((to - from) * i) / (count - 1)),
  }));
  return rings.reverse();
}

/** Stroke widths of one ring band: paint `outer`, then erase `inner`. */
export function ringBand(r: RippleRing, width: number): { outer: number; inner: number } {
  return { outer: round(2 * r.d + width), inner: round(Math.max(0, 2 * r.d - width)) };
}

/**
 * SVG fragment: `<defs>` with the ripple mask plus a rect painted through it. Coordinates are mark
 * units after `scale`; `box` is the half-size of the area to cover.
 */
export function rippleSvg(opts: {
  id: string;
  rings: RippleRing[];
  width: number;
  color: string;
  scale?: number;
  box?: number;
}): string {
  const s = opts.scale ?? 1;
  const box = opts.box ?? 100;
  const bands = opts.rings
    .map((r) => {
      const { outer, inner } = ringBand(r, opts.width);
      const g = maskGrey(r.o);
      return (
        `<path d="${MAW_MARK_PATH}" fill="${g}" stroke="${g}" stroke-width="${outer}"/>` +
        `<path d="${MAW_MARK_PATH}" fill="${MASK_OFF}" stroke="${MASK_OFF}" stroke-width="${inner}"/>`
      );
    })
    .join('');
  return (
    `<defs><mask id="${opts.id}" maskUnits="userSpaceOnUse" x="${-box}" y="${-box}" width="${2 * box}" height="${2 * box}">` +
    `<rect x="${-box}" y="${-box}" width="${2 * box}" height="${2 * box}" fill="${MASK_OFF}"/>` +
    `<g transform="scale(${s})" stroke-linejoin="round">${bands}</g>` +
    `</mask></defs>` +
    `<rect x="${-box}" y="${-box}" width="${2 * box}" height="${2 * box}" fill="${opts.color}" mask="url(#${opts.id})"/>`
  );
}

/** Standalone SVG of the mark for the brand kit: optional tile or disc behind it, optional ripple. */
export function mawMarkSvg(
  opts: {
    size?: number;
    fill?: string;
    background?: string | null;
    shape?: 'square' | 'circle';
    /** ripple rings around the mark (0 = none) */
    rings?: number;
    ringColor?: string;
    /** mark scale inside the 200-unit box (1 = edge to edge at ±100) */
    scale?: number;
    title?: string;
  } = {},
): string {
  const size = opts.size ?? 200;
  const fill = opts.fill ?? MAW_COLORS.ink;
  const scale = opts.scale ?? 0.92;
  let bg = '';
  if (opts.background) {
    bg =
      opts.shape === 'circle'
        ? `<circle r="100" fill="${opts.background}"/>`
        : `<rect x="-100" y="-100" width="200" height="200" fill="${opts.background}"/>`;
  }
  let ripple = '';
  if (opts.rings && opts.rings > 0) {
    const inner = rippleSvg({
      id: 'maw-ripple',
      rings: rippleRings({ count: opts.rings, start: 9, step: 13, from: 0.9, to: 0.16 }),
      width: 3,
      color: opts.ringColor ?? MAW_COLORS.white,
      scale,
    });
    ripple =
      opts.shape === 'circle'
        ? `<defs><clipPath id="maw-disc"><circle r="100"/></clipPath></defs><g clip-path="url(#maw-disc)">${inner}</g>`
        : inner;
  }
  const title = opts.title ? `<title>${opts.title}</title>` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MAW_VIEWBOX}" width="${size}" height="${size}">` +
    title +
    bg +
    ripple +
    `<path fill="${fill}" transform="scale(${scale})" d="${MAW_MARK_PATH}"/>` +
    `</svg>`
  );
}
