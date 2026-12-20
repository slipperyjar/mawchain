/** A card's live stats: REST snapshot first, then WS `token:{ta}` through the 250 ms batch store. */
import { useChannel } from '@degen/react';
import type { TokenStats } from '@degen/types';
import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import { LiveStatsStore, type LiveEntry } from '../lib/live';

export const LiveStatsContext = createContext<LiveStatsStore | null>(null);

const fallback = new LiveStatsStore();

export function useLiveStats(ta: string | null, base: TokenStats): LiveEntry {
  const store = useContext(LiveStatsContext) ?? fallback;
  useEffect(() => {
    if (ta) store.seed(ta, base);
  }, [store, ta, base]);
  useChannel(ta ? `token:${ta}` : null, (stats) => {
    if (ta) store.push(ta, stats);
  });
  const entry = useSyncExternalStore(
    (cb) => (ta ? store.subscribe(ta, cb) : () => undefined),
    () => (ta ? store.get(ta) : undefined),
  );
  if (!entry || entry.stats.updatedAt < base.updatedAt)
    return { stats: base, flash: null, flashSeq: 0 };
  return entry;
}
