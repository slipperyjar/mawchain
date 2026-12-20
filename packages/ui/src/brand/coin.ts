/** DEGEN coin glyph (mono, 24 grid): milled rim + the brand chevron. Never an emoji (03 §6). */
export const COIN = {
  viewBox: '0 0 24 24',
  stroke: 1.5,
  paths: [
    'M2.75 12a9.25 9.25 0 1 0 18.5 0a9.25 9.25 0 1 0 -18.5 0',
    'M6 12a6 6 0 1 0 12 0a6 6 0 1 0 -12 0',
    'M9.25 10.5L12 12.75l2.75-2.25',
    'M12 2.75v1.5M12 19.75v1.5M2.75 12h1.5M19.75 12h1.5',
  ],
} as const;

export function coinSvg(opts: { size?: number; color?: string } = {}): string {
  const size = opts.size ?? 24;
  const color = opts.color ?? 'currentColor';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${COIN.viewBox}" width="${size}" height="${size}">` +
    `<g fill="none" stroke="${color}" stroke-width="${COIN.stroke}" stroke-linecap="square">` +
    COIN.paths.map((d) => `<path d="${d}"/>`).join('') +
    `</g></svg>`
  );
}
