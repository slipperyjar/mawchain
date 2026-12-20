/**
 * Watchlist (P12 §1): kept in localStorage for everyone; after ADR-036 sign-in it is merged with
 * `/v1/me/watchlist` once (union, server order first) and every change is written back.
 */
import { isTA } from '@degen/sdk/address';
import type { TokenAddress } from '@degen/types';
import { create } from 'zustand';
import { readJson, writeJson } from './storage';

/** Same cap as the API (`PUT /me/watchlist`). */
export const WATCHLIST_MAX = 200;
const KEY = 'watchlist';

function isTaList(v: unknown): v is TokenAddress[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

export function normalizeWatchlist(list: readonly string[]): TokenAddress[] {
  const out: TokenAddress[] = [];
  const seen = new Set<string>();
  for (const ta of list) {
    if (seen.has(ta) || !isTA(ta)) continue;
    seen.add(ta);
    out.push(ta);
    if (out.length >= WATCHLIST_MAX) break;
  }
  return out;
}

/** Union for the first sync: the server list keeps its order, local-only items follow. */
export function mergeWatchlists(
  server: readonly string[],
  local: readonly string[],
): TokenAddress[] {
  return normalizeWatchlist([...server, ...local]);
}

export interface WatchlistState {
  tas: TokenAddress[];
  /** address whose server list is merged in; null while signed out */
  syncedFor: string | null;
  has: (ta: string) => boolean;
  toggle: (ta: TokenAddress) => TokenAddress[];
  replace: (tas: readonly string[], syncedFor?: string | null) => void;
  setSyncedFor: (addr: string | null) => void;
}

export const useWatchlist = create<WatchlistState>((set, get) => ({
  tas: normalizeWatchlist(readJson(KEY, [], isTaList)),
  syncedFor: null,
  has: (ta) => get().tas.includes(ta),
  toggle: (ta) => {
    const cur = get().tas;
    const next = cur.includes(ta) ? cur.filter((x) => x !== ta) : normalizeWatchlist([ta, ...cur]);
    writeJson(KEY, next);
    set({ tas: next });
    return next;
  },
  replace: (tas, syncedFor) => {
    const next = normalizeWatchlist(tas);
    writeJson(KEY, next);
    set(syncedFor === undefined ? { tas: next } : { tas: next, syncedFor });
  },
  setSyncedFor: (addr) => set({ syncedFor: addr }),
}));
