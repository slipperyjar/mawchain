/**
 * Own SVG charts of the Analytics tab (P15 §2, 03 §6): one measure per panel (never two y-scales),
 * a recessive grid, a 2px chem line for the floor, thin bars with a 2px gap and rounded tops for
 * volume and the price histogram, and a hover layer (crosshair or bar highlight + tooltip).
 * Values in tooltips and axes wear text colours; the marks carry the series.
 */
import type { NftHistoryPoint } from '@degen/types';
import { cn, formatAbsoluteTime } from '@degen/ui';
import { useCallback, useId, useState, type ReactNode } from 'react';
import { niceCeil, scale, type Bin } from '../lib/analytics';
import { fmtDegen } from '../lib/money';

const PAD_L = 8;
const PAD_R = 64;
/** Widest histogram bar: a lone price band should not span the whole chart. */
const MAX_BAR = 56;

/**
 * The chart is drawn at its real pixel width (the viewBox follows the element), so text and
 * strokes keep their size on a phone and on a wide screen instead of scaling with the SVG.
 */
function useChartWidth(): [(el: HTMLElement | null) => (() => void) | undefined, number] {
  const [w, setW] = useState(640);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    const set = (px: number) => setW(Math.max(240, Math.round(px)));
    set(el.clientWidth || 640);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => {
      if (e) set(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Bar path with 4px rounded top corners anchored on the baseline. */
function barPath(x: number, y: number, w: number, base: number): string {
  const h = base - y;
  if (h <= 0 || w <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${base}Z`;
}

function Tooltip({ x, w, children }: { x: number; w: number; children: ReactNode }) {
  const left = Math.min(92, Math.max(8, (x / w) * 100));
  return (
    <div
      role="status"
      className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 border border-line-strong bg-mud-950 px-2 py-1 text-12 text-bone shadow-stamp"
      style={{ left: `${left}%` }}
    >
      {children}
    </div>
  );
}

function Axis({ y, w, label }: { y: number; w: number; label: string }) {
  return (
    <g>
      <line x1={PAD_L} x2={w - PAD_R} y1={y} y2={y} stroke="var(--line)" strokeOpacity={0.5} />
      <text
        x={w - PAD_R + 6}
        y={y + 4}
        fill="var(--bone-faint)"
        fontFamily="var(--font-mono)"
        fontSize={11}
      >
        {label}
      </text>
    </g>
  );
}

/**
 * Floor (step line) over volume (bars), two panels on one time axis. `points` are oldest first.
 */
export function FloorVolumeChart({ points, tf }: { points: NftHistoryPoint[]; tf: '1h' | '1d' }) {
  const id = useId();
  const [ref, W] = useChartWidth();
  const [hover, setHover] = useState<number | null>(null);
  const floors = points.map((p) => (p.floor === null ? null : BigInt(p.floor)));
  const vols = points.map((p) => BigInt(p.volume));
  const fMax = niceCeil(floors.reduce<bigint>((m, f) => (f !== null && f > m ? f : m), 0n));
  const vMax = niceCeil(vols.reduce((m, v) => (v > m ? v : m), 0n));
  const n = Math.max(1, points.length);
  const step = (W - PAD_L - PAD_R) / n;
  const TOP_H = 150;
  const BOT_Y = TOP_H + 24;
  const BOT_H = 80;
  const xAt = (i: number) => PAD_L + step * i;

  let line = '';
  let pen = false;
  floors.forEach((f, i) => {
    if (f === null) {
      pen = false;
      return;
    }
    const y = TOP_H - scale(f, fMax, TOP_H - 8);
    line += pen ? `H${xAt(i)}V${y}H${xAt(i) + step}` : `M${xAt(i)},${y}H${xAt(i) + step}`;
    pen = true;
  });

  const h = hover !== null ? points[hover] : null;
  const fmtT = (t: number) =>
    tf === '1h' ? formatAbsoluteTime(t) : new Date(t).toLocaleDateString();
  return (
    <figure ref={ref} className="relative m-0">
      <svg
        viewBox={`0 0 ${W} ${BOT_Y + BOT_H + 18}`}
        className="block h-auto w-full"
        role="img"
        aria-labelledby={`${id}-t`}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W;
          const i = Math.floor((x - PAD_L) / step);
          setHover(i >= 0 && i < points.length ? i : null);
        }}
      >
        <title id={`${id}-t`}>Floor price and sales volume over time</title>
        <Axis y={TOP_H} w={W} label="0" />
        <Axis y={8} w={W} label={fmtDegen(fMax, { compact: true })} />
        <text x={PAD_L} y={20} fill="var(--bone-faint)" fontFamily="var(--font-mono)" fontSize={11}>
          FLOOR
        </text>
        <path d={line} fill="none" stroke="var(--chem)" strokeWidth={2} strokeLinejoin="round" />
        <Axis y={BOT_Y + BOT_H} w={W} label="0" />
        <Axis y={BOT_Y} w={W} label={fmtDegen(vMax, { compact: true })} />
        <text
          x={PAD_L}
          y={BOT_Y + 12}
          fill="var(--bone-faint)"
          fontFamily="var(--font-mono)"
          fontSize={11}
        >
          VOLUME
        </text>
        {vols.map((v, i) => (
          <path
            key={points[i]?.t ?? i}
            d={barPath(
              xAt(i) + 1,
              BOT_Y + BOT_H - scale(v, vMax, BOT_H),
              Math.max(1, step - 2),
              BOT_Y + BOT_H,
            )}
            fill="var(--khaki)"
            fillOpacity={hover === null || hover === i ? 0.9 : 0.45}
          />
        ))}
        {hover !== null && (
          <line
            x1={xAt(hover) + step / 2}
            x2={xAt(hover) + step / 2}
            y1={4}
            y2={BOT_Y + BOT_H}
            stroke="var(--chem)"
            strokeDasharray="3 3"
          />
        )}
        {points.length > 0 && (
          <>
            <text
              x={PAD_L}
              y={BOT_Y + BOT_H + 14}
              fill="var(--bone-faint)"
              fontSize={11}
              fontFamily="var(--font-mono)"
            >
              {fmtT(points[0]?.t ?? 0)}
            </text>
            <text
              x={W - PAD_R}
              y={BOT_Y + BOT_H + 14}
              textAnchor="end"
              fill="var(--bone-faint)"
              fontSize={11}
              fontFamily="var(--font-mono)"
            >
              {fmtT(points[points.length - 1]?.t ?? 0)}
            </text>
          </>
        )}
      </svg>
      {h && hover !== null && (
        <Tooltip x={xAt(hover) + step / 2} w={W}>
          <div className="font-mono text-bone-faint">{fmtT(h.t)}</div>
          <div>
            Floor <span className="font-mono">{h.floor ? fmtDegen(h.floor) : '—'}</span>
          </div>
          <div>
            Volume <span className="font-mono">{fmtDegen(h.volume)}</span> · {h.sales} sales
          </div>
        </Tooltip>
      )}
    </figure>
  );
}

/** Listing price distribution: one bar per price band, count on hover. */
export function PriceHistogram({ bins, className }: { bins: Bin[]; className?: string }) {
  const id = useId();
  const [ref, W] = useChartWidth();
  const [hover, setHover] = useState<number | null>(null);
  const H = 140;
  const maxCount = bins.reduce((m, b) => Math.max(m, b.count), 0);
  const cMax = niceCeil(BigInt(maxCount));
  const step = (W - PAD_L - PAD_R) / Math.max(1, bins.length);
  const barW = Math.max(1, Math.min(MAX_BAR, step - 2));
  const b = hover !== null ? bins[hover] : null;
  return (
    <figure ref={ref} className={cn('relative m-0', className)}>
      <svg
        viewBox={`0 0 ${W} ${H + 22}`}
        className="block h-auto w-full"
        role="img"
        aria-labelledby={`${id}-t`}
        onPointerLeave={() => setHover(null)}
      >
        <title id={`${id}-t`}>Number of listings per price band</title>
        <Axis y={H} w={W} label="0" />
        <Axis y={8} w={W} label={String(cMax)} />
        {bins.map((bin, i) => (
          <g key={bin.lo.toString()} onPointerEnter={() => setHover(i)}>
            <rect x={PAD_L + step * i} y={0} width={step} height={H} fill="transparent" />
            <path
              d={barPath(
                PAD_L + step * i + (step - barW) / 2,
                H - scale(BigInt(bin.count), cMax, H - 8),
                barW,
                H,
              )}
              fill="var(--khaki)"
              fillOpacity={hover === null || hover === i ? 0.9 : 0.45}
            />
          </g>
        ))}
        {bins.length > 0 && (
          <>
            <text
              x={PAD_L}
              y={H + 16}
              fill="var(--bone-faint)"
              fontSize={11}
              fontFamily="var(--font-mono)"
            >
              {fmtDegen(bins[0]?.lo ?? 0n)}
            </text>
            <text
              x={W - PAD_R}
              y={H + 16}
              textAnchor="end"
              fill="var(--bone-faint)"
              fontSize={11}
              fontFamily="var(--font-mono)"
            >
              {fmtDegen(bins[bins.length - 1]?.hi ?? 0n)}
            </text>
          </>
        )}
      </svg>
      {b && hover !== null && (
        <Tooltip x={PAD_L + step * hover + step / 2} w={W}>
          <span className="font-mono">
            {fmtDegen(b.lo)}–{fmtDegen(b.hi)}
          </span>{' '}
          · {b.count} {b.count === 1 ? 'listing' : 'listings'}
        </Tooltip>
      )}
    </figure>
  );
}
