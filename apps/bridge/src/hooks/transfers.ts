/** This browser's transfers (`lib/pending.ts` over localStorage) as a small reactive store. */
import { create } from 'zustand';
import {
  addTransfer,
  loadTransfers,
  updateTransfer,
  type KeyValue,
  type LocalTransfer,
} from '../lib/pending.ts';

const memory = new Map<string, string>();
const fallback: KeyValue = {
  getItem: (k) => memory.get(k) ?? null,
  setItem: (k, v) => void memory.set(k, v),
};

function storage(): KeyValue {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // access denied (sandboxed iframe, privacy mode)
  }
  return fallback;
}

export const useTransfers = create<{ list: LocalTransfer[] }>(() => ({
  list: loadTransfers(storage()),
}));

export function recordTransfer(t: LocalTransfer): void {
  useTransfers.setState({ list: addTransfer(storage(), t) });
}

export function markTransfer(
  id: string,
  patch: { done?: boolean; failed?: boolean; replaceId?: string },
): void {
  const cur = useTransfers.getState().list.find((x) => x.id === id);
  if (!cur) return;
  const same =
    (patch.done === undefined || patch.done === cur.done) &&
    (!patch.failed || cur.failed === true) &&
    (!patch.replaceId || patch.replaceId === id);
  if (same) return;
  useTransfers.setState({ list: updateTransfer(storage(), id, patch) });
}

/** Picks up transfers recorded in another tab. */
export function watchOtherTabs(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith('degen:bridge:'))
      useTransfers.setState({ list: loadTransfers(storage()) });
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
