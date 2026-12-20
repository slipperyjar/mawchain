/**
 * Contour painting shared by the worker (OffscreenCanvas) and the main-thread fallback. Lines are
 * scaled to cover the box; a 3% film grain (03 §4) is baked into the same canvas, so no SVG filter
 * has to be rasterised on the main thread.
 */
import { COLORS, type TopoLine } from '@degen/ui';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Box {
  width: number;
  height: number;
}

/** DPR cap: contour lines are 1px strokes; above 1.5 the canvas only costs memory and fill rate. */
export const MAX_DPR = 1.5;
export const FIELD: Box = { width: 1600, height: 900 };
const GRAIN_TILE = 96;
/** Peak alpha of one grain pixel (0..255); the mean is half of it: 3% coverage. */
const GRAIN_ALPHA = 16;

/** Deterministic xorshift noise so the grain is the same on every visit. */
export function grainPixels(seed: number, size = GRAIN_TILE): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < px.length; i += 4) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    px[i] = 255;
    px[i + 1] = 255;
    px[i + 2] = 255;
    px[i + 3] = x % (GRAIN_ALPHA + 1);
  }
  return px;
}

export function drawTopo(ctx: Ctx2D, lines: readonly TopoLine[], box: Box, dpr: number): void {
  const scale = Math.max(box.width / FIELD.width, box.height / FIELD.height);
  const ox = (box.width - FIELD.width * scale) / 2;
  const oy = (box.height - FIELD.height * scale) / 2;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
  ctx.lineJoin = 'round';
  for (const l of lines) {
    ctx.strokeStyle = l.major ? COLORS['line-strong'] : COLORS.line;
    ctx.lineWidth = (l.major ? 1.4 : 1) / scale;
    ctx.stroke(new Path2D(l.d));
  }
}

/** Overlays the grain tile across the whole canvas (device pixels). */
export function drawGrain(ctx: Ctx2D, tile: CanvasImageSource): void {
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

export function grainTile(seed: number): OffscreenCanvas | HTMLCanvasElement | null {
  const data = new ImageData(
    grainPixels(seed) as Uint8ClampedArray<ArrayBuffer>,
    GRAIN_TILE,
    GRAIN_TILE,
  );
  const c: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(GRAIN_TILE, GRAIN_TILE)
      : Object.assign(document.createElement('canvas'), { width: GRAIN_TILE, height: GRAIN_TILE });
  const ctx = c.getContext('2d') as Ctx2D | null;
  if (!ctx) return null;
  ctx.putImageData(data, 0, 0);
  return c;
}

/** Sizes the canvas for the box and paints contours + grain. */
export function paint(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  lines: readonly TopoLine[],
  box: Box,
  dpr: number,
  tile: CanvasImageSource | null,
): void {
  const d = Math.min(dpr || 1, MAX_DPR);
  canvas.width = Math.max(1, Math.round(box.width * d));
  canvas.height = Math.max(1, Math.round(box.height * d));
  const ctx = canvas.getContext('2d') as Ctx2D | null;
  if (!ctx) return;
  drawTopo(ctx, lines, box, d);
  if (tile) drawGrain(ctx, tile);
}

/** Seed string → 32-bit number (FNV-1a). */
export function seedNumber(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}
