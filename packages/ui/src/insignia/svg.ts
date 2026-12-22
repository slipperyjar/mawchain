import { COLORS, MAW_COLORS } from '../tokens';
import { INSIGNIA, INSIGNIA_DOT_R, INSIGNIA_STROKE, type InsigniaApp } from './paths';

/**
 * Standalone SVG string of an app icon (brand export, OG images, favicons of apps).
 * Colours are literal token values because the file lives outside our CSS.
 */
export function insigniaSvg(
  app: InsigniaApp,
  opts: { size?: number; stroke?: string; dot?: string } = {},
): string {
  const g = INSIGNIA[app];
  const size = opts.size ?? 24;
  const stroke = opts.stroke ?? COLORS.bone;
  const dot = opts.dot ?? MAW_COLORS['cyan-deep'];
  const paths = g.paths.map((d) => `<path d="${d}"/>`).join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}">` +
    `<title>${g.label} — ${g.depicts}</title>` +
    `<g fill="none" stroke="${stroke}" stroke-width="${INSIGNIA_STROKE}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>` +
    `<circle cx="${g.dot[0]}" cy="${g.dot[1]}" r="${INSIGNIA_DOT_R}" fill="${dot}"/>` +
    `</svg>`
  );
}
