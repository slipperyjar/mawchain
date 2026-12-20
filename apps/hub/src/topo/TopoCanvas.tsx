/**
 * Hero background: procedural contour lines with a 3% grain (03 §4), painted with a capped device
 * pixel ratio. Where OffscreenCanvas is available the worker generates and paints, so the main thread
 * spends nothing on it (P16 §1 performance budget); otherwise the worker returns lines and the page
 * paints them. Under reduced motion the terrain is static; otherwise it drifts very slowly (CSS
 * transform, compositor only). Decorative: hidden from assistive tech.
 */
import { useEffect, useRef } from 'react';
import type { TopoRequest, TopoResponse } from './topo.worker.ts';
import { grainTile, paint, seedNumber, type Box } from './paint.ts';

export { MAX_DPR } from './paint.ts';

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { width: Math.max(1, r.width), height: Math.max(1, r.height) };
};

export function TopoCanvas({ seed }: { seed: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = host.current;
    if (!root || typeof Worker === 'undefined' || typeof Path2D === 'undefined') return;
    // A fresh canvas per effect run: control of a canvas can be transferred only once.
    const canvas = document.createElement('canvas');
    canvas.className = 'hub-topo__canvas';
    root.prepend(canvas);
    const worker = new Worker(new URL('./topo.worker.ts', import.meta.url), { type: 'module' });
    const send = (m: TopoRequest, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
    const dpr = () => window.devicePixelRatio || 1;
    const ready = () => {
      canvas.dataset.ready = 'true';
    };

    let repaint: () => void;
    if (typeof canvas.transferControlToOffscreen === 'function') {
      const off = canvas.transferControlToOffscreen();
      send({ type: 'offscreen', seed, canvas: off, box: boxOf(canvas), dpr: dpr() }, [off]);
      worker.onmessage = (ev: MessageEvent<TopoResponse>) => {
        if (ev.data.type === 'painted') ready();
      };
      repaint = () => send({ type: 'resize', box: boxOf(canvas), dpr: dpr() });
    } else {
      let lines: Extract<TopoResponse, { type: 'lines' }>['lines'] | null = null;
      const tile = grainTile(seedNumber(seed));
      repaint = () => {
        if (lines) paint(canvas, lines, boxOf(canvas), dpr(), tile);
      };
      worker.onmessage = (ev: MessageEvent<TopoResponse>) => {
        if (ev.data.type !== 'lines') return;
        lines = ev.data.lines;
        requestAnimationFrame(() => {
          repaint();
          ready();
        });
        worker.terminate();
      };
      send({ type: 'lines', seed });
    }

    let raf = 0;
    let first = true;
    const ro = new ResizeObserver(() => {
      // the first callback fires on observe(); the initial paint is already scheduled
      if (first) {
        first = false;
        return;
      }
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(repaint);
    });
    ro.observe(canvas);
    return () => {
      worker.terminate();
      ro.disconnect();
      cancelAnimationFrame(raf);
      canvas.remove();
    };
  }, [seed]);
  return (
    <div ref={host} className="hub-topo" aria-hidden="true">
      <div className="hub-topo__glow" />
    </div>
  );
}
