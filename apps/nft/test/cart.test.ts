import { describe, expect, it } from 'vitest';
import {
  cartTotal,
  fillSweep,
  MAX_CART,
  rebuildCart,
  rebuildNotice,
  sweepCollection,
  toCartLine,
  type CartLine,
  type ChainListing,
} from '../src/lib/cart';

const C = 'maw1collection';
const line = (id: number, price: string, seller = 'seller', collection = C): CartLine => ({
  listingId: id,
  collection,
  collectionName: 'Rats',
  nftId: String(id),
  name: `Rat #${id}`,
  image: null,
  price,
  seller,
  royaltyBps: 500,
});
const chain = (l: CartLine, patch: Partial<ChainListing> = {}): ChainListing => ({
  id: l.listingId,
  collection: l.collection,
  nftId: l.nftId,
  seller: l.seller,
  price: BigInt(l.price),
  expiresAt: null,
  ...patch,
});

describe('cart rebuild against the chain', () => {
  it('keeps an unchanged cart as is', () => {
    const lines = [line(1, '10'), line(2, '20')];
    const r = rebuildCart(lines, new Map(lines.map((l) => [l.listingId, chain(l)])), 'me', 1000);
    expect(r.changed).toBe(false);
    expect(r.total).toBe(30n);
    expect(rebuildNotice(r)).toBeNull();
  });

  it('drops gone, expired and own listings and reprices the rest', () => {
    const a = line(1, '10');
    const b = line(2, '20');
    const c = line(3, '30');
    const d = line(4, '40', 'me');
    const e = line(5, '50');
    const map = new Map<number, ChainListing | null>([
      [1, chain(a, { price: 12n })],
      [2, null],
      [3, chain(c, { expiresAt: 1000 })], // exclusive: expired at block time 1000
      [4, chain(d)],
      [5, chain(e, { nftId: '99' })], // the id now points at another NFT
    ]);
    const r = rebuildCart([a, b, c, d, e, a], map, 'me', 1000);
    expect(r.lines.map((l) => [l.listingId, l.price])).toEqual([[1, '12']]);
    expect(r.dropped.map((x) => [x.line.listingId, x.reason])).toEqual([
      [2, 'gone'],
      [3, 'expired'],
      [4, 'own'],
      [5, 'gone'],
    ]);
    expect(r.repriced).toEqual([{ line: a, from: 10n, to: 12n }]);
    expect(r.total).toBe(12n);
    expect(rebuildNotice(r)).toBe(
      'Cart rebuilt: 3 listings are gone, 1 of your own removed, 1 price changed. Review the total and buy again.',
    );
  });

  it('a listing still valid one ms before its expiry stays', () => {
    const a = line(1, '10');
    const r = rebuildCart([a], new Map([[1, chain(a, { expiresAt: 1001 })]]), 'me', 1000);
    expect(r.changed).toBe(false);
  });
});

describe('sweep', () => {
  const candidates = Array.from({ length: 30 }, (_, i) => line(100 + i, String(10 + i)));

  it('fills the cheapest N up to 20, skipping own listings and lines already in', () => {
    const own = line(200, '1', 'me');
    const filled = fillSweep([candidates[0] as CartLine], [own, ...candidates], 5, 'me');
    expect(filled.map((l) => l.listingId)).toEqual([100, 101, 102, 103, 104]);
    expect(fillSweep([], candidates, 50, null)).toHaveLength(MAX_CART);
    expect(cartTotal(fillSweep([], candidates, 3, null))).toBe(10n + 11n + 12n);
  });

  it('sweeping one collection leaves the others in the cart', () => {
    const other = line(1, '5', 'x', 'maw1other');
    const out = sweepCollection([other, candidates[5] as CartLine], C, candidates, 3, null);
    expect(out.map((l) => l.listingId)).toEqual([1, 100, 101, 102]);
    expect(sweepCollection(out, C, candidates, 0, null)).toEqual([other]);
    // room is what the other collections leave
    const full = Array.from({ length: 19 }, (_, i) => line(i + 1, '1', 'x', 'maw1other'));
    expect(sweepCollection(full, C, candidates, 5, null)).toHaveLength(20);
  });

  it('builds a line only from a listed item', () => {
    const item = { collection: C, id: '7', name: 'Rat #7', image: null, listing: null };
    expect(toCartLine(item, { name: 'Rats', royaltyBps: 500 })).toBeNull();
    expect(
      toCartLine(
        { ...item, listing: { id: 9, price: '15', seller: 's' } },
        { name: 'Rats', royaltyBps: 500 },
      ),
    ).toMatchObject({ listingId: 9, nftId: '7', price: '15', royaltyBps: 500 });
  });
});
