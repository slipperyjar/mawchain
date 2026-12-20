/**
 * Settlement math of the chain, integer base units only (00 §9.5). Shown for information: the
 * chain decides the actual split (01 §10–§11), and the UI never sends amounts it computed here
 * except `max_total` of a sweep, which is the sum of the listed prices the buyer accepted.
 */

/** One sale (01 §11): royalty = floor(price × bps / 10000), fee = ceil(price × bps / 10000). */
export interface Settlement {
  price: bigint;
  royalty: bigint;
  fee: bigint;
  seller: bigint;
}

export function settle(price: bigint, royaltyBps: number, marketFeeBps: number): Settlement {
  if (price < 0n) throw new RangeError('price must not be negative');
  const royalty = (price * BigInt(royaltyBps)) / 10_000n;
  const fee = (price * BigInt(marketFeeBps) + 9_999n) / 10_000n;
  return { price, royalty, fee, seller: price - royalty - fee };
}

/** "You receive" of a listing or an accepted offer: the price minus royalty and market fee. */
export function youReceive(price: bigint, royaltyBps: number, marketFeeBps: number): bigint {
  return settle(price, royaltyBps, marketFeeBps).seller;
}

/** Sum of several sales (the sweep cart): each listing is settled separately on chain. */
export function sweepBreakdown(
  lines: ReadonlyArray<{ price: bigint; royaltyBps: number }>,
  marketFeeBps: number,
): Settlement {
  return lines.reduce<Settlement>(
    (acc, l) => {
      const s = settle(l.price, l.royaltyBps, marketFeeBps);
      return {
        price: acc.price + s.price,
        royalty: acc.royalty + s.royalty,
        fee: acc.fee + s.fee,
        seller: acc.seller + s.seller,
      };
    },
    { price: 0n, royalty: 0n, fee: 0n, seller: 0n },
  );
}

/** Mint cost (01 §10): paid = price × quantity; fee = ceil(paid × mint_fee_bps / 10000). */
export function mintCost(
  price: bigint,
  quantity: number,
  mintFeeBps: number,
): { paid: bigint; fee: bigint; creator: bigint } {
  const paid = price * BigInt(quantity);
  const fee = (paid * BigInt(mintFeeBps) + 9_999n) / 10_000n;
  return { paid, fee, creator: paid - fee };
}

/** Escrow of a collection offer (01 §11): price per item × quantity. */
export const offerEscrow = (pricePerItem: bigint, quantity: number): bigint =>
  pricePerItem * BigInt(quantity);
