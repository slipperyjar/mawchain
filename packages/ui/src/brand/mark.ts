import { MAW_COLORS } from '../tokens';
import { MAW_MARK_PATH, MAW_VIEWBOX, mawMarkSvg } from './maw-mark';

/**
 * Brand mark: the MAW mark (03 §11), two triangles, one up and one down, overlapping in the
 * middle. Filled, one colour. 200×200 grid centred on 0,0; `scale` keeps clear space inside it.
 */
export const MARK = {
  viewBox: MAW_VIEWBOX,
  size: 200,
  path: MAW_MARK_PATH,
  scale: 0.92,
} as const;

/** Standalone SVG of the mark; optional square background tile (favicons, avatars). */
export function markSvg(
  opts: {
    size?: number;
    /** mark colour */
    fill?: string;
    background?: string | null;
    /** clear space around the mark as a share of the tile, 0–0.4 */
    padding?: number;
    shape?: 'square' | 'circle';
    rings?: number;
    ringColor?: string;
  } = {},
): string {
  const pad = Math.max(0, Math.min(0.4, opts.padding ?? 0));
  return mawMarkSvg({
    size: opts.size ?? 32,
    fill: opts.fill ?? MAW_COLORS.ink,
    background: opts.background ?? null,
    shape: opts.shape,
    rings: opts.rings,
    ringColor: opts.ringColor,
    scale: MARK.scale * (1 - pad * 2),
  });
}
