/**
 * Live token stats for the board (P11 §4): WS `token:{ta}` updates are buffered and applied in
 * one batch every 250 ms, so a burst of trades re-renders each card once. A card whose buy or
 * sell counter grew gets a 600 ms flash in the side's colour (03 §5).
 */
import type { TokenStats } from '@degen/types';

export const BATCH_MS = 250;
export const FLASH_MS = 600;

export type FlashSide = 'buy' | 'sell';

export interface LiveEntry {
  stats: TokenStats;
  /** side of the latest trade while the flash lasts, else null */
  flash: FlashSide | null;
  /** increments on every flash, so a second trade restarts the CSS animation */
  flashSeq: number;
}

/** Which side traded between two stats snapshots (by the 24 h buy/sell counters), or null. */
export function tradeSide(prev: TokenStats | undefined, next: TokenStats): FlashSide | null {
  if (!prev) return null;
  const db = next.txns.h24.buys - prev.txns.h24.buys;
  const ds = next.txns.h24.sells - prev.txns.h24.sells;
  if (db <= 0 && ds <= 0) return null;
  return db >= ds ? 'buy' : 'sell';
}

type Listener = () => void;

export class LiveStatsStore {
  private readonly current = new Map<string, LiveEntry>();
  private readonly pending = new Map<string, TokenStats>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly flashTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly batchMs = BATCH_MS,
    private readonly flashMs = FLASH_MS,
  ) {}

  get(ta: string): LiveEntry | undefined {
    return this.current.get(ta);
  }

  subscribe(ta: string, cb: Listener): () => void {
    let set = this.listeners.get(ta);
    if (!set) this.listeners.set(ta, (set = new Set()));
    set.add(cb);
    return () => {
      set.delete(cb);
      if (set.size === 0) this.listeners.delete(ta);
    };
  }

  /** Seeds a card's stats from REST without flashing (only if nothing newer is known). */
  seed(ta: string, stats: TokenStats): void {
    const cur = this.current.get(ta);
    if (cur && cur.stats.updatedAt >= stats.updatedAt) return;
    this.current.set(ta, { stats, flash: cur?.flash ?? null, flashSeq: cur?.flashSeq ?? 0 });
  }

  /** Queues a WS update; applied with the next batch. */
  push(ta: string, stats: TokenStats): void {
    this.pending.set(ta, stats);
    this.timer ??= setTimeout(() => this.flush(), this.batchMs);
  }

  flush(): void {
    this.timer = null;
    const batch = [...this.pending];
    this.pending.clear();
    for (const [ta, stats] of batch) {
      const cur = this.current.get(ta);
      if (cur && cur.stats.updatedAt > stats.updatedAt) continue;
      const side = tradeSide(cur?.stats, stats);
      this.current.set(ta, {
        stats,
        flash: side ?? cur?.flash ?? null,
        flashSeq: (cur?.flashSeq ?? 0) + (side ? 1 : 0),
      });
      if (side) this.scheduleUnflash(ta);
      this.emit(ta);
    }
  }

  private scheduleUnflash(ta: string): void {
    const prev = this.flashTimers.get(ta);
    if (prev) clearTimeout(prev);
    this.flashTimers.set(
      ta,
      setTimeout(() => {
        this.flashTimers.delete(ta);
        const cur = this.current.get(ta);
        if (!cur) return;
        this.current.set(ta, { ...cur, flash: null });
        this.emit(ta);
      }, this.flashMs),
    );
  }

  private emit(ta: string): void {
    this.listeners.get(ta)?.forEach((cb) => cb());
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.flashTimers.forEach((t) => clearTimeout(t));
    this.flashTimers.clear();
  }
}

/** Buffers items and hands them over in batches (new coins from WS `tokens:new`). */
export class Batcher<T> {
  private buf: T[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private readonly onFlush: (items: T[]) => void,
    private readonly ms = BATCH_MS,
  ) {}
  push(item: T): void {
    this.buf.push(item);
    this.timer ??= setTimeout(() => this.flush(), this.ms);
  }
  flush(): void {
    this.timer = null;
    if (this.buf.length === 0) return;
    const items = this.buf;
    this.buf = [];
    this.onFlush(items);
  }
  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.buf = [];
  }
}
