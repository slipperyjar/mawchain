/**
 * Server copies of the personal settings while the main wallet has an ADR-036 session (02 §3, §6):
 * `/v1/me/settings/terminal` (server wins on sign-in), `/v1/me/tracked-wallets` and
 * `/v1/me/watchlist` (union on sign-in). Later local changes are written back after a short debounce.
 * The trading wallets never sign in: the session belongs to the main address only (P13 §1).
 */
import { useEffect } from 'react';
import { useSession } from '@degen/react';
import { useSettings } from '../state/settings';
import { mergeTracked, useTracked } from '../state/tracked';
import { normalizeWatchlist, useWatchlist } from '../state/watchlist';
import { useTerminal } from '../terminal/context';

const PUSH_DEBOUNCE_MS = 800;

interface Syncable<S> {
  getState: () => S;
  subscribe: (fn: (s: S, prev: S) => void) => () => void;
}

/** Debounced write-back of `pick(state)` while `syncedFor === address`. */
function useWriteBack<S extends { syncedFor: string | null }, V>(
  store: Syncable<S>,
  address: string | null,
  pick: (s: S) => V,
  push: (v: V) => Promise<unknown>,
) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = store.subscribe((s, prev) => {
      if (!address || s.syncedFor !== address || prev.syncedFor !== address) return;
      if (pick(s) === pick(prev)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void push(pick(store.getState())).catch(() => undefined);
      }, PUSH_DEBOUNCE_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
    // pick/push are module-level or stable per api
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, store]);
}

export function useAccountSync(): void {
  const { api } = useTerminal();
  const { session } = useSession();
  const address = session?.address ?? null;

  useEffect(() => {
    if (!address) {
      useSettings.getState().setSyncedFor(null);
      useTracked.getState().setSyncedFor(null);
      useWatchlist.getState().setSyncedFor(null);
      return;
    }
    let live = true;
    if (useSettings.getState().syncedFor !== address)
      void api
        .terminalSettings()
        .then((s) => {
          if (live) useSettings.getState().loadTerminal(s, address);
        })
        .catch(() => undefined);
    if (useTracked.getState().syncedFor !== address)
      void api
        .trackedWallets()
        .then(async (server) => {
          if (!live) return;
          const merged = mergeTracked(server, useTracked.getState().wallets);
          if (JSON.stringify(merged) !== JSON.stringify(server))
            await api.putTrackedWallets(merged);
          if (live) useTracked.getState().replace(merged, address);
        })
        .catch(() => undefined);
    if (useWatchlist.getState().syncedFor !== address)
      void api
        .watchlist()
        .then(async (server) => {
          if (!live) return;
          const merged = normalizeWatchlist([...server, ...useWatchlist.getState().tas]);
          if (merged.join() !== server.join()) await api.putWatchlist(merged);
          if (live) useWatchlist.getState().replace(merged, address);
        })
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [address, api]);

  useWriteBack(
    useSettings,
    address,
    (s) => s.terminal,
    (v) => api.putTerminalSettings(v),
  );
  useWriteBack(
    useTracked,
    address,
    (s) => s.wallets,
    (v) => api.putTrackedWallets(v),
  );
  useWriteBack(
    useWatchlist,
    address,
    (s) => s.tas,
    (v) => api.putWatchlist(v),
  );
}
