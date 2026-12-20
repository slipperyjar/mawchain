/**
 * Watchlist (shared with the screener through `/v1/me/watchlist`, 02 §3): localStorage for
 * everyone, merged with the server list once after sign-in and written back on change. The terminal
 * uses it for the migration alert and the star on the token page.
 */
import { isTA } from '@degen/sdk/address';
import type { TokenAddress } from '@degen/types';
import { create } from 'zustand';
import { readJson, writeJson } from '../lib/storage';

/** Same cap as the API (`PUT /me/watchlist`). */
export const WATCHLIST_MAX = 200;
const KEY = 'watchlist';

export function normalizeWatchlist(list: readonly unknown[]): TokenAddress[] {
  const out: TokenAddress[] = [];
  const seen = new Set<string>();
  for (const ta of list) {
    if (typeof ta !== 'string' || seen.has(ta) || !isTA(ta)) continue;
    seen.add(ta);
    out.push(ta);
    if (out.length >= WATCHLIST_MAX) break;
  }
  return out;
}

export interface WatchlistState {
  tas: TokenAddress[];
  syncedFor: string | null;
  toggle: (ta: TokenAddress) => void;
  replace: (tas: readonly unknown[], syncedFor?: string | null) => void;
  setSyncedFor: (addr: string | null) => void;
}

export const useWatchlist = create<WatchlistState>((set, get) => ({
  tas: readJson(KEY, [], (v) => (Array.isArray(v) ? normalizeWatchlist(v) : null)),
  syncedFor: null,
  toggle: (ta) => {
    const cur = get().tas;
    const next = cur.includes(ta) ? cur.filter((x) => x !== ta) : normalizeWatchlist([ta, ...cur]);
    writeJson(KEY, next);
    set({ tas: next });
  },
  replace: (tas, syncedFor) => {
    const next = normalizeWatchlist(tas);
    writeJson(KEY, next);
    set(syncedFor === undefined ? { tas: next } : { tas: next, syncedFor });
  },
  setSyncedFor: (addr) => set({ syncedFor: addr }),
}));
