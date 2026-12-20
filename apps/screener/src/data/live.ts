/**
 * Live stats for table rows (P12 §5): `token:{ta}` subscriptions for the rows on screen only (the
 * hub allows 200 per connection), updates buffered and flushed every 250 ms (00 §9.7), and a
 * flash tone per row when a flush carries new trades (more buys → up, more sells → down).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useChannel, useDegen } from '@degen/react';
import type { SocketStatus } from '@degen/sdk';
import type { TokenStats, TokenWithStats } from '@degen/types';
import type { LiveStatus } from '@degen/ui';

export const LIVE_FLUSH_MS = 250;
export const LIVE_MAX_SUBS = 150;
export const FLASH_MS = 600;

export type FlashTone = 'up' | 'down';

/** Tone of the trades between two stats snapshots of a token, or null when none happened. */
export function tradeTone(prev: TokenStats | null | undefined, next: TokenStats): FlashTone | null {
  if (!prev) return null;
  const buys = next.txns.h24.buys - prev.txns.h24.buys;
  const sells = next.txns.h24.sells - prev.txns.h24.sells;
  const b = buys > 0 ? buys : 0;
  const s = sells > 0 ? sells : 0;
  if (b === 0 && s === 0) {
    // the 24 h window can drop old trades at the same time: fall back to the 5 m window
    const b5 = next.txns.m5.buys - prev.txns.m5.buys;
    const s5 = next.txns.m5.sells - prev.txns.m5.sells;
    if (b5 <= 0 && s5 <= 0) return null;
    return b5 >= s5 ? 'up' : 'down';
  }
  return b >= s ? 'up' : 'down';
}

/** Merged rows of the previous call, by TA: lets an unchanged row keep its object identity. */
export type MergeCache = Map<
  string,
  { base: TokenWithStats; stats: TokenStats; row: TokenWithStats }
>;

/**
 * Rows with the newer of (REST, WS) stats. With a cache, a row whose REST object and live stats are
 * the same as last time comes back as the same object, so memoized table rows skip re-rendering.
 */
export function mergeLive(
  rows: readonly TokenWithStats[],
  live: ReadonlyMap<string, TokenStats>,
  cache?: MergeCache,
): TokenWithStats[] {
  if (live.size === 0) {
    cache?.clear();
    return rows as TokenWithStats[];
  }
  const used = new Set<string>();
  const out = rows.map((r) => {
    const s = r.ta ? live.get(r.ta) : undefined;
    if (!r.ta || !s || s.updatedAt < r.stats.updatedAt) return r;
    if (!cache) return { ...r, stats: s };
    used.add(r.ta);
    const hit = cache.get(r.ta);
    if (hit && hit.base === r && hit.stats === s) return hit.row;
    const row = { ...r, stats: s };
    cache.set(r.ta, { base: r, stats: s, row });
    return row;
  });
  if (cache) for (const ta of cache.keys()) if (!used.has(ta)) cache.delete(ta);
  return out;
}

export function useLiveStats(
  visible: readonly string[],
  baseOf: (ta: string) => TokenStats | undefined,
  max = LIVE_MAX_SUBS,
) {
  const { ws } = useDegen();
  const [live, setLive] = useState<ReadonlyMap<string, TokenStats>>(() => new Map());
  const [flash, setFlash] = useState<ReadonlyMap<string, FlashTone>>(() => new Map());
  const liveRef = useRef(live);
  liveRef.current = live;
  const baseRef = useRef(baseOf);
  baseRef.current = baseOf;
  const buffer = useRef(new Map<string, TokenStats>());
  const subs = useRef(new Map<string, () => void>());

  const wanted = visible.slice(0, max).join('|');
  useEffect(() => {
    const want = new Set(wanted ? wanted.split('|') : []);
    for (const [ta, off] of subs.current)
      if (!want.has(ta)) {
        off();
        subs.current.delete(ta);
      }
    for (const ta of want)
      if (!subs.current.has(ta))
        subs.current.set(
          ta,
          ws.subscribe(`token:${ta}`, (s) => {
            buffer.current.set(ta, s);
          }),
        );
  }, [wanted, ws]);

  useEffect(() => {
    const all = subs.current;
    return () => {
      for (const off of all.values()) off();
      all.clear();
    };
  }, [ws]);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const id = setInterval(() => {
      if (buffer.current.size === 0) return;
      const batch = buffer.current;
      buffer.current = new Map();
      const prev = liveRef.current;
      const next = new Map(prev);
      const tones = new Map<string, FlashTone>();
      for (const [ta, s] of batch) {
        const before = prev.get(ta) ?? baseRef.current(ta);
        if (before && s.updatedAt < before.updatedAt) continue;
        const tone = tradeTone(before, s);
        if (tone) tones.set(ta, tone);
        next.set(ta, s);
      }
      liveRef.current = next;
      setLive(next);
      if (tones.size > 0) {
        setFlash((f) => new Map([...f, ...tones]));
        const t = setTimeout(() => {
          timers.delete(t);
          setFlash((f) => {
            const out = new Map(f);
            for (const [ta, tone] of tones) if (out.get(ta) === tone) out.delete(ta);
            return out;
          });
        }, FLASH_MS);
        timers.add(t);
      }
    }, LIVE_FLUSH_MS);
    return () => {
      clearInterval(id);
      for (const t of timers) clearTimeout(t);
    };
  }, []);

  /** Drop live entries older than a fresh REST snapshot (keeps the map small). */
  const prune = useCallback((rows: readonly TokenWithStats[]) => {
    const cur = liveRef.current;
    if (cur.size === 0) return;
    let changed = false;
    const next = new Map(cur);
    for (const r of rows) {
      const s = r.ta ? next.get(r.ta) : undefined;
      if (s && r.ta && s.updatedAt < r.stats.updatedAt) {
        next.delete(r.ta);
        changed = true;
      }
    }
    if (changed) {
      liveRef.current = next;
      setLive(next);
    }
  }, []);

  return { live, flash, prune };
}

/** Tokens created after the page loaded (`tokens:new`), newest first, capped. */
export function useNewTokens(enabled: boolean, cap = 200) {
  const [items, setItems] = useState<TokenWithStats[]>([]);
  useChannel(enabled ? 'tokens:new' : null, (t) => {
    setItems((list) => [t, ...list.filter((x) => x.ta !== t.ta)].slice(0, cap));
  });
  return items;
}

/** Prepends fresh tokens to a list without duplicates. */
export function withFresh(
  fresh: readonly TokenWithStats[],
  rows: readonly TokenWithStats[],
): TokenWithStats[] {
  if (fresh.length === 0) return rows as TokenWithStats[];
  const known = new Set(rows.map((r) => r.ta));
  return [...fresh.filter((t) => !known.has(t.ta)), ...rows];
}

export function liveOf(s: SocketStatus): LiveStatus {
  if (s === 'open') return 'live';
  if (s === 'closed') return 'offline';
  return 'reconnecting';
}

/** WebSocket state as a live dot status. */
export function useSocketLive(): LiveStatus {
  const { ws } = useDegen();
  const [status, setStatus] = useState<SocketStatus>(ws.status);
  useEffect(() => ws.onStatus(setStatus), [ws]);
  return liveOf(status);
}
