/**
 * Live feed of the tracked wallets (P13 §4): `trades:wallet:{addr}` for every tracked wallet,
 * buffered and flushed every 250 ms, plus the last few trades of each wallet from REST when it is
 * first tracked in this tab. Runs app-wide (the tracker page and the "tracked wallet buys" alert
 * read it).
 */
import { useEffect, useRef } from 'react';
import type { Address, Trade } from '@degen/types';
import { create } from 'zustand';
import { useTracked } from '../state/tracked';
import { useTerminal } from '../terminal/context';

export const FEED_MAX = 300;
export const FEED_FLUSH_MS = 250;
/** REST history per newly tracked wallet. */
const HISTORY_PER_WALLET = 10;
const HISTORY_CONCURRENCY = 4;

export interface TrackedFeedState {
  trades: Trade[];
  /** trades that arrived live in the last flush (for alerts) */
  lastLive: Trade[];
  /** wallets that could not be followed live (socket subscription limit) */
  unfollowed: number;
  add: (list: readonly Trade[], live: boolean) => void;
  setUnfollowed: (n: number) => void;
}

/** Newest first, de-duplicated by id, at most `FEED_MAX`. */
export function mergeFeed(cur: readonly Trade[], add: readonly Trade[]): Trade[] {
  const seen = new Set(cur.map((t) => t.id));
  const fresh = add.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  if (fresh.length === 0) return cur as Trade[];
  return [...fresh, ...cur].sort((a, b) => b.ts - a.ts).slice(0, FEED_MAX);
}

export const useTrackedFeed = create<TrackedFeedState>((set, get) => ({
  trades: [],
  lastLive: [],
  unfollowed: 0,
  add: (list, live) => {
    const known = new Set(get().trades.map((t) => t.id));
    const fresh = list.filter((t) => !known.has(t.id));
    set({ trades: mergeFeed(get().trades, list), ...(live ? { lastLive: fresh } : {}) });
  },
  setUnfollowed: (n) => set({ unfollowed: n }),
}));

export function useTrackedFeedRuntime(): void {
  const { ws, api } = useTerminal();
  const wallets = useTracked((s) => s.wallets);
  const key = wallets.map((w) => w.address).join('|');
  const fetched = useRef(new Set<Address>());
  const buffer = useRef<Trade[]>([]);

  useEffect(() => {
    const id = setInterval(() => {
      if (buffer.current.length === 0) return;
      const batch = buffer.current;
      buffer.current = [];
      useTrackedFeed.getState().add(batch, true);
    }, FEED_FLUSH_MS);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const addrs = key ? key.split('|') : [];
    const offs: Array<() => void> = [];
    let unfollowed = 0;
    for (const a of addrs) {
      try {
        offs.push(ws.subscribe(`trades:wallet:${a}`, (t) => buffer.current.push(t)));
      } catch {
        unfollowed++;
      }
    }
    useTrackedFeed.getState().setUnfollowed(unfollowed);

    // recent history of wallets not fetched yet in this tab
    const todo = addrs.filter((a) => !fetched.current.has(a));
    const ctrl = new AbortController();
    let next = 0;
    const worker = async () => {
      while (next < todo.length && !ctrl.signal.aborted) {
        const a = todo[next++];
        if (!a) break;
        try {
          const page = await api.walletTrades(a, { limit: HISTORY_PER_WALLET }, ctrl.signal);
          fetched.current.add(a);
          useTrackedFeed.getState().add(page.items, false);
        } catch {
          // aborted or failed: tried again on the next change of the list
        }
      }
    };
    void Promise.all(Array.from({ length: HISTORY_CONCURRENCY }, worker));
    return () => {
      ctrl.abort();
      for (const off of offs) off();
    };
  }, [key, ws, api]);
}
