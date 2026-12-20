/**
 * Latency of every terminal trade (P13 §5 budget), shown in the dev overlay (`?debug=1`):
 *
 * - click → sent: the click (or hotkey) to the signed tx going out (`broadcasting`), budget 150 ms;
 * - sent → included: in ms and in blocks, budget about 1–2 blocks;
 * - included → UI: the confirmed trade reaching the position (WS `trades:wallet:{addr}`), budget 1 s.
 *
 * Times come from `performance.now()` (monotonic). Samples stay in memory only.
 */
export type LatencyStage = 'quoted' | 'sent' | 'checktx' | 'included' | 'ui';

export interface LatencySample {
  id: string;
  ta: string;
  side: 'buy' | 'sell';
  wallet: string;
  venue: 'curve' | 'amm' | null;
  /** quote served from memory (no network) */
  warm: boolean;
  t0: number;
  marks: Partial<Record<LatencyStage, number>>;
  sentHeight: number | null;
  includedHeight: number | null;
  failed: boolean;
}

export const LATENCY_BUDGET = { clickToSentMs: 150, sentToIncludedBlocks: 2, includedToUiMs: 1000 };
const MAX_SAMPLES = 50;

export interface LatencyStats {
  n: number;
  p50: number | null;
  p95: number | null;
  last: number | null;
}

function percentile(sorted: readonly number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[i] ?? null;
}

export function stats(values: readonly number[]): LatencyStats {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: values.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    last: values.length ? (values[values.length - 1] ?? null) : null,
  };
}

/** Span of a sample between two marks (or t0), or null when either is missing. */
export function span(s: LatencySample, from: LatencyStage | 't0', to: LatencyStage): number | null {
  const a = from === 't0' ? s.t0 : s.marks[from];
  const b = s.marks[to];
  return a === undefined || b === undefined ? null : b - a;
}

export class LatencyLog {
  private samples: LatencySample[] = [];
  private readonly listeners = new Set<() => void>();
  private version = 0;

  constructor(private readonly now: () => number = () => performance.now()) {}

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  /** Changes on every update (for useSyncExternalStore). */
  getVersion = (): number => this.version;

  list(): readonly LatencySample[] {
    return this.samples;
  }

  private emit(): void {
    this.version++;
    for (const l of this.listeners) l();
  }

  start(s: Omit<LatencySample, 'marks' | 'sentHeight' | 'includedHeight' | 'failed'>): void {
    this.samples = [
      ...this.samples.slice(-(MAX_SAMPLES - 1)),
      { ...s, marks: {}, sentHeight: null, includedHeight: null, failed: false },
    ];
    this.emit();
  }

  private patch(id: string, fn: (s: LatencySample) => LatencySample): void {
    const i = this.samples.findIndex((s) => s.id === id);
    if (i < 0) return;
    const next = [...this.samples];
    next[i] = fn(next[i] as LatencySample);
    this.samples = next;
    this.emit();
  }

  /** First mark of a stage wins (a retried broadcast keeps the original time). */
  mark(id: string, stage: LatencyStage, extra: { height?: number | null } = {}): void {
    const t = this.now();
    this.patch(id, (s) => {
      if (s.marks[stage] !== undefined) return s;
      return {
        ...s,
        marks: { ...s.marks, [stage]: t },
        ...(stage === 'sent' && extra.height !== undefined ? { sentHeight: extra.height } : {}),
        ...(stage === 'included' && extra.height !== undefined
          ? { includedHeight: extra.height }
          : {}),
      };
    });
  }

  fail(id: string): void {
    this.patch(id, (s) => ({ ...s, failed: true }));
  }

  /** Summary of the successful samples per budget line. */
  summary() {
    const ok = this.samples.filter((s) => !s.failed);
    const pick = (f: (s: LatencySample) => number | null) =>
      ok.map(f).filter((v): v is number => v !== null);
    return {
      clickToSent: stats(pick((s) => span(s, 't0', 'sent'))),
      sentToIncluded: stats(pick((s) => span(s, 'sent', 'included'))),
      blocksToInclusion: stats(
        pick((s) =>
          s.sentHeight !== null && s.includedHeight !== null
            ? Math.max(0, s.includedHeight - s.sentHeight)
            : null,
        ),
      ),
      // the indexer's trade can reach the tab before the tx watcher reports inclusion: 0 then
      includedToUi: stats(
        pick((s) => {
          const v = span(s, 'included', 'ui');
          return v === null ? null : Math.max(0, v);
        }),
      ),
      warmShare: ok.length ? ok.filter((s) => s.warm).length / ok.length : null,
    };
  }
}
