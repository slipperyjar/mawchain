/**
 * The sweep cart (P15 §2), kept in localStorage per network so it survives a reload of the in-app
 * browser. Lines only describe what the buyer picked; prices are re-read from the chain before
 * every signature (lib/cart.ts `rebuildCart`).
 */
import { CHAIN, getEnv } from '@degen/config';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { MAX_CART, type CartLine } from '../lib/cart';

interface CartState {
  lines: CartLine[];
  /** true when the line was added; false when the cart is full or it was there already */
  add: (line: CartLine) => boolean;
  remove: (listingId: number) => void;
  toggle: (line: CartLine) => boolean;
  set: (lines: CartLine[]) => void;
  clear: () => void;
  has: (listingId: number) => boolean;
}

const isLine = (v: unknown): v is CartLine => {
  const l = v as Partial<CartLine> | null;
  return (
    !!l &&
    typeof l.listingId === 'number' &&
    typeof l.collection === 'string' &&
    typeof l.nftId === 'string' &&
    typeof l.price === 'string' &&
    /^\d+$/.test(l.price) &&
    typeof l.seller === 'string' &&
    typeof l.royaltyBps === 'number'
  );
};

export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      lines: [],
      add: (line) => {
        const { lines } = get();
        if (lines.length >= MAX_CART || lines.some((l) => l.listingId === line.listingId))
          return false;
        set({ lines: [...lines, line] });
        return true;
      },
      remove: (id) => set({ lines: get().lines.filter((l) => l.listingId !== id) }),
      toggle: (line) => {
        if (get().has(line.listingId)) {
          get().remove(line.listingId);
          return false;
        }
        return get().add(line);
      },
      set: (lines) => set({ lines: lines.slice(0, MAX_CART) }),
      clear: () => set({ lines: [] }),
      has: (id) => get().lines.some((l) => l.listingId === id),
    }),
    {
      name: `${CHAIN.codename}:nft:cart:${CHAIN.chainIds[getEnv()]}`,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ lines: s.lines }),
      merge: (persisted, current) => {
        const raw = (persisted as { lines?: unknown } | undefined)?.lines;
        const lines = Array.isArray(raw) ? raw.filter(isLine).slice(0, MAX_CART) : [];
        return { ...current, lines };
      },
    },
  ),
);
