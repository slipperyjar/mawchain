/**
 * Tracked wallets (P13 §4): localStorage for everyone; with an ADR-036 session of the main wallet the
 * list is merged once with `/v1/me/tracked-wallets` (union, server first) and written back on change.
 */
import { isAddress } from '@degen/sdk/address';
import type { Address, TrackedWallet } from '@degen/types';
import { create } from 'zustand';
import { readJson, writeJson } from '../lib/storage';
import { TRACKED_MAX, cleanLabel, colorOfTag, nextColor, tagOf } from '../lib/tracker';

const KEY = 'tracked';

/** Valid, de-duplicated, palette-coloured list of at most `TRACKED_MAX`. */
export function normalizeTracked(list: readonly unknown[]): TrackedWallet[] {
  const out: TrackedWallet[] = [];
  const seen = new Set<string>();
  for (const v of list) {
    if (typeof v !== 'object' || v === null) continue;
    const w = v as Partial<TrackedWallet>;
    if (typeof w.address !== 'string' || !isAddress(w.address) || seen.has(w.address)) continue;
    seen.add(w.address);
    const color = typeof w.color === 'string' ? w.color : '';
    out.push({
      address: w.address,
      label: cleanLabel(typeof w.label === 'string' ? w.label : ''),
      color: colorOfTag(tagOf({ address: w.address, color })),
    });
    if (out.length >= TRACKED_MAX) break;
  }
  return out;
}

export interface TrackedState {
  wallets: TrackedWallet[];
  syncedFor: string | null;
  byAddress: () => Map<Address, TrackedWallet>;
  add: (address: Address, label: string) => boolean;
  update: (address: Address, patch: Partial<Pick<TrackedWallet, 'label' | 'color'>>) => void;
  remove: (address: Address) => void;
  replace: (list: readonly unknown[], syncedFor?: string | null) => void;
  setSyncedFor: (addr: string | null) => void;
}

let cache: { list: TrackedWallet[]; map: Map<Address, TrackedWallet> } | null = null;

export const useTracked = create<TrackedState>((set, get) => {
  const save = (wallets: TrackedWallet[]) => {
    writeJson(KEY, wallets);
    set({ wallets });
  };
  return {
    wallets: readJson(KEY, [], (v) => (Array.isArray(v) ? normalizeTracked(v) : null)),
    syncedFor: null,
    byAddress: () => {
      const list = get().wallets;
      if (cache?.list !== list) cache = { list, map: new Map(list.map((w) => [w.address, w])) };
      return cache.map;
    },
    add: (address, label) => {
      const cur = get().wallets;
      if (!isAddress(address) || cur.some((w) => w.address === address)) return false;
      if (cur.length >= TRACKED_MAX) return false;
      save([...cur, { address, label: cleanLabel(label), color: nextColor(cur) }]);
      return true;
    },
    update: (address, patch) =>
      save(
        normalizeTracked(
          get().wallets.map((w) => (w.address === address ? { ...w, ...patch } : w)),
        ),
      ),
    remove: (address) => save(get().wallets.filter((w) => w.address !== address)),
    replace: (list, syncedFor) => {
      const wallets = normalizeTracked(list);
      writeJson(KEY, wallets);
      set(syncedFor === undefined ? { wallets } : { wallets, syncedFor });
    },
    setSyncedFor: (addr) => set({ syncedFor: addr }),
  };
});

/** Union for the first sync: the server list keeps its order and colours, local-only wallets follow. */
export function mergeTracked(
  server: readonly TrackedWallet[],
  local: readonly TrackedWallet[],
): TrackedWallet[] {
  return normalizeTracked([...server, ...local]);
}
