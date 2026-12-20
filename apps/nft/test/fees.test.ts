import { describe, expect, it } from 'vitest';
import { mintCost, offerEscrow, settle, sweepBreakdown, youReceive } from '../src/lib/fees';

describe('settlement math (01 §10–§11)', () => {
  it('royalty rounds down, the fee rounds up, the parts add up to the price', () => {
    const s = settle(1_000_001n, 500, 200);
    expect(s.royalty).toBe(50_000n); // floor(50000.05)
    expect(s.fee).toBe(20_001n); // ceil(20000.02)
    expect(s.royalty + s.fee + s.seller).toBe(1_000_001n);
  });

  it('"You receive" is the seller share', () => {
    expect(youReceive(10_000_000n, 1000, 200)).toBe(10_000_000n - 1_000_000n - 200_000n);
    expect(youReceive(1n, 0, 200)).toBe(0n); // a 1-unit sale: the fee ceil takes it all
    expect(() => settle(-1n, 0, 0)).toThrow(RangeError);
  });

  it('a sweep settles each listing separately', () => {
    const b = sweepBreakdown(
      [
        { price: 3n, royaltyBps: 500 },
        { price: 3n, royaltyBps: 500 },
      ],
      200,
    );
    // per listing: royalty floor(0.15)=0, fee ceil(0.06)=1 → twice
    expect(b).toEqual({ price: 6n, royalty: 0n, fee: 2n, seller: 4n });
  });

  it('mint fee rounds up in favour of the protocol', () => {
    expect(mintCost(1_000_000n, 3, 250)).toEqual({
      paid: 3_000_000n,
      fee: 75_000n,
      creator: 2_925_000n,
    });
    expect(mintCost(1n, 1, 250)).toEqual({ paid: 1n, fee: 1n, creator: 0n });
    expect(mintCost(0n, 10, 250)).toEqual({ paid: 0n, fee: 0n, creator: 0n });
  });

  it('collection offer escrow is price × quantity', () => {
    expect(offerEscrow(2_500_000n, 4)).toBe(10_000_000n);
  });
});
