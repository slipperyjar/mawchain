/// <reference lib="webworker" />
/**
 * Generates the hub's topographic contours off the main thread (P16 §1: the landing page keeps a
 * short main-thread budget). Same generator as @degen/ui `TopoBackground` and `brand/export/topo.svg`.
 *
 * Two modes:
 * - `offscreen`: the page transferred its canvas; the worker generates, paints and repaints on resize,
 *   so the main thread never touches a path.
 * - `lines`: browsers without OffscreenCanvas get the lines back and paint them on the main thread.
 */
import { generateTopo, type TopoLine } from '@degen/ui';
import { FIELD, paint, grainTile, seedNumber, type Box } from './paint.ts';

export type TopoRequest =
  | { type: 'offscreen'; seed: string; canvas: OffscreenCanvas; box: Box; dpr: number }
  | { type: 'resize'; box: Box; dpr: number }
  | { type: 'lines'; seed: string };

export type TopoResponse = { type: 'painted' } | { type: 'lines'; lines: TopoLine[] };

const post = (m: TopoResponse) => (self as unknown as Worker).postMessage(m);
const generate = (seed: string) =>
  generateTopo({ seed, width: FIELD.width, height: FIELD.height, cell: 14 });

let state: {
  canvas: OffscreenCanvas;
  lines: TopoLine[];
  tile: OffscreenCanvas | HTMLCanvasElement | null;
} | null = null;

self.onmessage = (ev: MessageEvent<TopoRequest>) => {
  const m = ev.data;
  if (m.type === 'lines') {
    post({ type: 'lines', lines: generate(m.seed) });
    return;
  }
  if (m.type === 'offscreen') {
    state = { canvas: m.canvas, lines: generate(m.seed), tile: grainTile(seedNumber(m.seed)) };
    paint(state.canvas, state.lines, m.box, m.dpr, state.tile);
    post({ type: 'painted' });
    return;
  }
  if (state) paint(state.canvas, state.lines, m.box, m.dpr, state.tile);
};
