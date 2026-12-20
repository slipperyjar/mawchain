/**
 * Dev overlay of the latency budget (P13 §5), shown with `?debug=1` (kept for the tab session):
 * click → sent ≤ 150 ms, sent → included in ~1–2 blocks, included → UI ≤ 1 s, per trade and as
 * p50/p95 over the last 50 trades.
 */
import { useState } from 'react';
import { X } from 'lucide-react';
import { IconButton, cn } from '@degen/ui';
import { useLatencyVersion, useTerminal } from '../terminal/context';
import { LATENCY_BUDGET, span, type LatencySample, type LatencyStats } from '../trade/latency';

const KEY = 'degen:trade:debug';

export function debugEnabled(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('debug');
    if (q === '1') sessionStorage.setItem(KEY, '1');
    if (q === '0') sessionStorage.removeItem(KEY);
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

const ms = (v: number | null) => (v === null ? '—' : `${Math.round(v)} ms`);

/** The indexer's trade can reach the tab before the tx watcher reports inclusion: that is 0 ms. */
function uiSpan(x: LatencySample): number | null {
  const v = span(x, 'included', 'ui');
  return v === null ? null : Math.max(0, v);
}

function Row({
  metric,
  label,
  s,
  budget,
  unit = 'ms',
}: {
  metric: string;
  label: string;
  s: LatencyStats;
  budget: number;
  unit?: 'ms' | 'blocks';
}) {
  const fmt = (v: number | null) => (v === null ? '—' : unit === 'ms' ? ms(v) : `${v}`);
  const over = s.p95 !== null && s.p95 > budget;
  // data-* carry the raw numbers for the E2E latency report (README "Latency")
  return (
    <tr data-metric={metric} data-n={s.n} data-p50={s.p50 ?? ''} data-p95={s.p95 ?? ''}>
      <th scope="row" className="pr-3 text-left font-normal text-bone-dim">
        {label}
      </th>
      <td className="pr-3">{fmt(s.p50)}</td>
      <td className={cn('pr-3', over ? 'text-down' : 'text-up')}>{fmt(s.p95)}</td>
      <td className="text-bone-faint">
        ≤ {budget} {unit}
      </td>
    </tr>
  );
}

export function DebugOverlay() {
  const { latency } = useTerminal();
  useLatencyVersion();
  const [open, setOpen] = useState(true);
  if (!open) return null;
  const s = latency.summary();
  const last = [...latency.list()].slice(-8).reverse();
  return (
    <aside
      className="fixed bottom-20 left-2 z-50 max-w-[calc(100vw-16px)] border border-line-strong bg-mud-950 p-3 font-mono text-12 text-bone md:bottom-4"
      aria-label="Latency debug"
      data-testid="latency-overlay"
    >
      <div className="mb-2 flex items-center justify-between gap-4">
        <span className="mark">
          [ LATENCY · {s.clickToSent.n} trades · warm{' '}
          {s.warmShare === null ? '—' : `${Math.round(s.warmShare * 100)}%`} ]
        </span>
        <IconButton label="Close the latency overlay" size="sm" onClick={() => setOpen(false)}>
          <X size={14} strokeWidth={1.5} />
        </IconButton>
      </div>
      <table className="tabular">
        <thead>
          <tr className="text-bone-faint">
            <th />
            <th className="pr-3 text-left font-normal">p50</th>
            <th className="pr-3 text-left font-normal">p95</th>
            <th className="text-left font-normal">budget</th>
          </tr>
        </thead>
        <tbody>
          <Row
            metric="clickToSent"
            label="click → sent"
            s={s.clickToSent}
            budget={LATENCY_BUDGET.clickToSentMs}
          />
          <Row
            metric="blocksToInclusion"
            label="sent → included"
            s={s.blocksToInclusion}
            budget={LATENCY_BUDGET.sentToIncludedBlocks}
            unit="blocks"
          />
          <Row
            metric="sentToIncluded"
            label="sent → included"
            s={s.sentToIncluded}
            budget={LATENCY_BUDGET.sentToIncludedBlocks * 2000}
          />
          <Row
            metric="includedToUi"
            label="included → UI"
            s={s.includedToUi}
            budget={LATENCY_BUDGET.includedToUiMs}
          />
        </tbody>
      </table>
      {last.length > 0 && (
        <ol className="mt-2 grid gap-0.5 text-bone-dim" data-testid="latency-samples">
          {last.map((x) => (
            <li key={x.id} className={x.failed ? 'text-down' : undefined}>
              {x.side} {x.venue ?? '?'} {x.warm ? 'warm' : 'cold'} · sent{' '}
              {ms(span(x, 't0', 'sent'))} · incl {ms(span(x, 'sent', 'included'))} · ui{' '}
              {ms(uiSpan(x))}
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
