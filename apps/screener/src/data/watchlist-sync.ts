/**
 * Keeps the local watchlist and `/v1/me/watchlist` in step while signed in (P12 §1): the first
 * sync merges both lists (union), later changes are written back after a short debounce.
 */
import { useEffect, useRef } from 'react';
import { useDegen, useSession } from '@degen/react';
import { mergeWatchlists, useWatchlist } from '../lib/watchlist';

const PUSH_DEBOUNCE_MS = 600;

export function useWatchlistSync(): { syncing: boolean; error: Error | null } {
  const { api } = useDegen();
  const { session } = useSession();
  const address = session?.address ?? null;
  const syncedFor = useWatchlist((s) => s.syncedFor);
  const status = useRef<{ syncing: boolean; error: Error | null }>({ syncing: false, error: null });

  // first sync after sign-in (or after switching accounts)
  useEffect(() => {
    if (!address) {
      if (useWatchlist.getState().syncedFor !== null) useWatchlist.getState().setSyncedFor(null);
      return;
    }
    if (syncedFor === address) return;
    let live = true;
    status.current = { syncing: true, error: null };
    void (async () => {
      try {
        const server = await api.watchlist();
        if (!live) return;
        const merged = mergeWatchlists(server, useWatchlist.getState().tas);
        if (merged.join() !== server.join()) await api.putWatchlist(merged);
        if (!live) return;
        useWatchlist.getState().replace(merged, address);
        status.current = { syncing: false, error: null };
      } catch (e) {
        status.current = { syncing: false, error: e instanceof Error ? e : new Error(String(e)) };
      }
    })();
    return () => {
      live = false;
    };
  }, [address, syncedFor, api]);

  // push local changes once synced
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = useWatchlist.subscribe((s, prev) => {
      if (!address || s.syncedFor !== address || prev.syncedFor !== address) return;
      if (s.tas === prev.tas) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void api.putWatchlist(useWatchlist.getState().tas).catch(() => undefined);
      }, PUSH_DEBOUNCE_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [address, api]);

  return status.current;
}
