/**
 * Local cache of this browser's transfers (`degen:bridge:transfers`): the history shows them
 * before the indexer has a row (deposits are not on Degen until minted, withdrawals are not
 * released until attesters sign). Everything read back is validated; a bad entry is dropped.
 */
import { cleanText } from '@degen/sdk/core';
import { parseTrackId, trackPath } from './track.ts';
import type { Direction } from './networks.ts';

export const STORAGE_KEY = 'degen:bridge:transfers';
export const MAX_ENTRIES = 50;
export const MAX_AGE_MS = 30 * 24 * 3600_000;

export interface LocalTransfer {
  /** tracker id (`in.…`, `out.…`, `burn.…`) */
  id: string;
  dir: Direction;
  /** external network id */
  chain: string;
  symbol: string;
  decimals: number;
  /** base units */
  amount: string;
  recipient: string;
  createdAt: number;
  /** no longer in flight: arrived, or failed when `failed` is set */
  done: boolean;
  failed?: boolean;
}

const SYMBOL_RE = /^[A-Za-z0-9.-]{1,16}$/;
const RECIPIENT_RE = /^[0-9A-Za-z]{20,90}$/;

function valid(x: unknown, now: number): LocalTransfer | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const parsed = typeof o.id === 'string' ? parseTrackId(o.id) : null;
  if (!parsed) return null;
  const id = trackPath(parsed);
  if (o.dir !== 'in' && o.dir !== 'out') return null;
  if (typeof o.chain !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(o.chain)) return null;
  if (typeof o.symbol !== 'string' || !SYMBOL_RE.test(o.symbol)) return null;
  if (
    typeof o.decimals !== 'number' ||
    !Number.isInteger(o.decimals) ||
    o.decimals < 0 ||
    o.decimals > 18
  )
    return null;
  if (typeof o.amount !== 'string' || !/^\d{1,40}$/.test(o.amount)) return null;
  if (typeof o.recipient !== 'string' || !RECIPIENT_RE.test(o.recipient)) return null;
  if (typeof o.createdAt !== 'number' || !Number.isFinite(o.createdAt)) return null;
  if (o.createdAt > now + 60_000 || now - o.createdAt > MAX_AGE_MS) return null;
  return {
    id,
    dir: o.dir,
    chain: o.chain,
    symbol: cleanText(o.symbol),
    decimals: o.decimals,
    amount: o.amount,
    recipient: o.recipient,
    createdAt: o.createdAt,
    done: o.done === true || o.failed === true,
    ...(o.failed === true ? { failed: true } : {}),
  };
}

/** Minimal storage surface (localStorage, or a Map in tests). */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadTransfers(store: KeyValue, now = Date.now()): LocalTransfer[] {
  let raw: unknown;
  try {
    raw = JSON.parse(store.getItem(STORAGE_KEY) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: LocalTransfer[] = [];
  for (const x of raw) {
    const t = valid(x, now);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_ENTRIES);
}

function save(store: KeyValue, list: LocalTransfer[]): void {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_ENTRIES)));
  } catch {
    // Storage full or blocked (private mode): the tracker still works from its URL.
  }
}

/** Adds or replaces a transfer (by id), newest first. */
export function addTransfer(store: KeyValue, t: LocalTransfer, now = Date.now()): LocalTransfer[] {
  const list = loadTransfers(store, now).filter((x) => x.id !== t.id);
  const next = [t, ...list];
  save(store, next);
  return next;
}

/** Marks a transfer finished; `replaceId` moves it to its resolved id (`burn.…` → `out.…`). */
export function updateTransfer(
  store: KeyValue,
  id: string,
  patch: { done?: boolean; failed?: boolean; replaceId?: string },
  now = Date.now(),
): LocalTransfer[] {
  const list = loadTransfers(store, now);
  const next = list.map((x) =>
    x.id === id
      ? {
          ...x,
          ...(patch.done !== undefined ? { done: patch.done } : {}),
          ...(patch.failed ? { done: true, failed: true } : {}),
          id: patch.replaceId ?? x.id,
        }
      : x,
  );
  const dedup = next.filter((x, i) => next.findIndex((y) => y.id === x.id) === i);
  save(store, dedup);
  return dedup;
}
