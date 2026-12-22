/**
 * Native coin glyph (mono, 24 grid): a rim and the MAW mark inside it. Never an emoji (03 §6).
 * `paths` are stroked, `fill` is the filled mark; both take the current colour.
 */
export const COIN = {
  viewBox: '0 0 24 24',
  stroke: 1.5,
  paths: ['M2.75 12a9.25 9.25 0 1 0 18.5 0a9.25 9.25 0 1 0 -18.5 0'],
  fill: 'M9.54 7.36L6.8 12.7L12.37 12.7ZM14.46 16.64L17.2 11.3L11.63 11.3Z',
} as const;

export function coinSvg(opts: { size?: number; color?: string } = {}): string {
  const size = opts.size ?? 24;
  const color = opts.color ?? 'currentColor';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${COIN.viewBox}" width="${size}" height="${size}">` +
    `<g fill="none" stroke="${color}" stroke-width="${COIN.stroke}" stroke-linecap="round">` +
    COIN.paths.map((d) => `<path d="${d}"/>`).join('') +
    `</g><path fill="${color}" d="${COIN.fill}"/></svg>`
  );
}
