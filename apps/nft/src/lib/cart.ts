/**
 * Sweep cart (P15 §2): up to 20 listings, bought atomically with one `MsgBuy{listing_ids,
 * max_total}`. Before signing, every line is re-checked against the chain; listings that vanished,
 * expired, changed price or belong to the buyer are dropped or repriced, and the buyer confirms the
 * rebuilt cart again. Pure functions here, the store and the chain reads live in state/cart.ts.
 */

export const MAX_CART = 20;

export interface CartLine {
  listingId: number;
  collection: string;
  collectionName: string;
  nftId: string;
  name: string;
  image: string | null;
  /** udegen the buyer accepted */
  price: string;
  seller: string;
  royaltyBps: number;
}

/** A listing as the chain sees it now (null = no such listing). */
export interface ChainListing {
  id: number;
  collection: string;
  nftId: string;
  seller: string;
  price: bigint;
  expiresAt: number | null;
}

export type DropReason = 'gone' | 'expired' | 'own';

export interface RebuildResult {
  lines: CartLine[];
  dropped: Array<{ line: CartLine; reason: DropReason }>;
  repriced: Array<{ line: CartLine; from: bigint; to: bigint }>;
  changed: boolean;
  total: bigint;
}

export const cartTotal = (lines: readonly CartLine[]): bigint =>
  lines.reduce((s, l) => s + BigInt(l.price), 0n);

/**
 * Rebuilds the cart from fresh chain reads. `now` is the chain clock: a listing expiring at or
 * before it is invalid on chain already (01 §11).
 */
export function rebuildCart(
  lines: readonly CartLine[],
  chain: ReadonlyMap<number, ChainListing | null>,
  buyer: string,
  now: number,
): RebuildResult {
  const out: CartLine[] = [];
  const dropped: RebuildResult['dropped'] = [];
  const repriced: RebuildResult['repriced'] = [];
  const seen = new Set<number>();
  for (const line of lines) {
    if (seen.has(line.listingId)) continue;
    seen.add(line.listingId);
    const c = chain.get(line.listingId) ?? null;
    if (!c || c.collection !== line.collection || c.nftId !== line.nftId) {
      dropped.push({ line, reason: 'gone' });
      continue;
    }
    if (c.expiresAt !== null && c.expiresAt <= now) {
      dropped.push({ line, reason: 'expired' });
      continue;
    }
    if (c.seller === buyer) {
      dropped.push({ line, reason: 'own' });
      continue;
    }
    const was = BigInt(line.price);
    if (c.price !== was) {
      repriced.push({ line, from: was, to: c.price });
      out.push({ ...line, price: c.price.toString(), seller: c.seller });
    } else out.push(line);
  }
  const kept = out.slice(0, MAX_CART);
  return {
    lines: kept,
    dropped,
    repriced,
    changed: dropped.length > 0 || repriced.length > 0 || kept.length !== lines.length,
    total: cartTotal(kept),
  };
}

/**
 * "Sweep N cheapest": the cart plus the cheapest candidates not in it, up to `n` (≤ 20).
 * Candidates come sorted cheapest first; the buyer's own listings are skipped.
 */
export function fillSweep(
  lines: readonly CartLine[],
  candidates: readonly CartLine[],
  n: number,
  buyer: string | null,
): CartLine[] {
  const target = Math.max(0, Math.min(MAX_CART, n));
  const out = lines.slice(0, target);
  const ids = new Set(out.map((l) => l.listingId));
  for (const c of candidates) {
    if (out.length >= target) break;
    if (ids.has(c.listingId) || (buyer && c.seller === buyer)) continue;
    ids.add(c.listingId);
    out.push(c);
  }
  return out;
}

/** The cheapest `n` lines of one collection, the rest of the cart untouched (sweep slider). */
export function sweepCollection(
  lines: readonly CartLine[],
  collection: string,
  candidates: readonly CartLine[],
  n: number,
  buyer: string | null,
): CartLine[] {
  const others = lines.filter((l) => l.collection !== collection);
  const room = Math.max(0, MAX_CART - others.length);
  const picked = fillSweep([], candidates, Math.min(n, room), buyer);
  return [...others, ...picked];
}

/** Human summary of a rebuild for the notice above the Buy button. */
export function rebuildNotice(r: RebuildResult): string | null {
  if (!r.changed) return null;
  const parts: string[] = [];
  const gone = r.dropped.filter((d) => d.reason !== 'own').length;
  const own = r.dropped.filter((d) => d.reason === 'own').length;
  if (gone) parts.push(`${gone} ${gone === 1 ? 'listing is' : 'listings are'} gone`);
  if (own) parts.push(`${own} of your own removed`);
  if (r.repriced.length)
    parts.push(`${r.repriced.length} ${r.repriced.length === 1 ? 'price' : 'prices'} changed`);
  return `Cart rebuilt: ${parts.join(', ')}. Review the total and buy again.`;
}

/** A cart line from an item with an active listing (null when it is not listed). */
export function toCartLine(
  item: {
    collection: string;
    id: string;
    name: string;
    image: string | null;
    listing: { id: number; price: string; seller: string } | null;
  },
  collection: { name: string; royaltyBps: number },
): CartLine | null {
  if (!item.listing) return null;
  return {
    listingId: item.listing.id,
    collection: item.collection,
    collectionName: collection.name,
    nftId: item.id,
    name: item.name,
    image: item.image,
    price: item.listing.price,
    seller: item.listing.seller,
    royaltyBps: collection.royaltyBps,
  };
}
