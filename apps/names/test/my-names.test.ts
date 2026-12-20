import { describe, expect, it } from 'vitest';
import type { NameView } from '../src/lib/queries';
import { sortForRenewal, sumPrices } from '../src/pages/MyNames';

const view = (name: string, expiresAt: number): NameView => ({
  name,
  owner: 'maw1owner',
  status: 1,
  expiresAt,
  primary: false,
  records: { avatar: '', x: '', telegram: '', website: '', text: '' },
  avatarVerified: false,
  address: null,
});

describe('bulk renew helpers', () => {
  it('sums integer prices and refuses unknown parts', () => {
    expect(sumPrices(['100000000', '5000000000'])).toBe(5_100_000_000n);
    expect(sumPrices([])).toBe(0n);
    expect(sumPrices(['1', null])).toBeNull();
    expect(sumPrices(['1.5'])).toBeNull();
    // beyond Number precision stays exact
    expect(sumPrices(['9007199254740993', '1'])).toBe(9_007_199_254_740_994n);
  });

  it('orders by soonest expiry, then by name', () => {
    const sorted = sortForRenewal([view('b', 20), view('c', 10), view('a', 20)]);
    expect(sorted.map((v) => v.name)).toEqual(['c', 'a', 'b']);
  });
});
