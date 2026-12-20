/**
 * Procedural topographic contour lines (03 §4): fractal simplex noise → marching squares (d3-contour).
 * Pure and deterministic per seed, so the same picture renders in the browser and in brand export.
 */
import { contours } from 'd3-contour';
import { createNoise2D } from 'simplex-noise';
import { mulberry32, seedFrom } from './hash';

export interface TopoOptions {
  seed: string | number;
  width: number;
  height: number;
  /** grid cell size in px; smaller = smoother and heavier (default 12) */
  cell?: number;
  /** contour spacing in noise units (default 0.11) */
  step?: number;
  /** noise feature size in px (default 420) */
  scale?: number;
}

export interface TopoLine {
  d: string;
  /** every 5th line is an «index contour», drawn heavier */
  major: boolean;
}

export function generateTopo(o: TopoOptions): TopoLine[] {
  const cell = o.cell ?? 12;
  const step = o.step ?? 0.11;
  const scale = o.scale ?? 420;
  const noise = createNoise2D(mulberry32(seedFrom(o.seed)));
  // One extra cell on each side: d3-contour closes rings along the grid border, which we crop out.
  const cols = Math.ceil(o.width / cell) + 3;
  const rows = Math.ceil(o.height / cell) + 3;
  const values = new Float64Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const px = (x - 1) * cell;
      const py = (y - 1) * cell;
      let v = 0;
      let amp = 1;
      let freq = 1 / scale;
      for (let oct = 0; oct < 3; oct++) {
        v += amp * noise(px * freq, py * freq);
        amp *= 0.45;
        freq *= 2.1;
      }
      values[y * cols + x] = v;
    }
  }
  const thresholds: number[] = [];
  for (let t = -1.3; t <= 1.3; t += step) thresholds.push(Math.round(t * 1000) / 1000);
  const gen = contours().size([cols, rows]).thresholds(thresholds);
  const out: TopoLine[] = [];
  gen(Array.from(values)).forEach((mp, i) => {
    let d = '';
    for (const polygon of mp.coordinates) {
      for (const ring of polygon) {
        ring.forEach(([x, y], j) => {
          const sx = Math.round(((x ?? 0) - 1) * cell * 10) / 10;
          const sy = Math.round(((y ?? 0) - 1) * cell * 10) / 10;
          d += `${j === 0 ? 'M' : 'L'}${sx} ${sy}`;
        });
        d += 'Z';
      }
    }
    if (d) out.push({ d, major: i % 5 === 0 });
  });
  return out;
}
