import { describe, expect, it } from 'vitest';
import { DENOM } from '@degen/config';
import { math } from '@degen/sdk';
import type { Activity } from '@degen/types';
import {
  addDec,
  addPreview,
  createPreview,
  depositsFromActivity,
  estimateAccruedFees,
  pairedAmount,
  removePreview,
  shareBps,
  sharesForPercent,
  valueInQuote,
  withdrawable,
} from '../src/lib/liquidity.ts';
import { marketDivergenceBps } from '../src/lib/price.ts';

const TOKEN = 't/token';
const pool = {
  denom0: TOKEN,
  denom1: DENOM.base,
  reserve0: '4000000000',
  reserve1: '1000000000',
  totalShares: '2000000000',
};

describe('add liquidity', () => {
  it('pairs the other side at the pool price, rounded up', () => {
    expect(pairedAmount(pool, 0, 4_000_001n)).toBe(1_000_001n); // ceil(4000001 / 4)
    expect(pairedAmount(pool, 1, 1_000_000n)).toBe(4_000_000n);
    expect(pairedAmount(pool, 0, 0n)).toBe(0n);
  });

  it('previews shares with the chain math and applies slippage', () => {
    const p = addPreview(pool, 4_000_000n, 1_000_000n, 100);
    const chain = math.amm.addLiquidityShares(
      pool.reserve0,
      pool.reserve1,
      pool.totalShares,
      4_000_000n,
      1_000_000n,
    );
    expect(p.shares).toBe(BigInt(chain.shares));
    expect(p.shares).toBe(2_000_000n);
    expect(p.minShares).toBe(1_980_000n);
    expect(p.shareAfterBps).toBe(9); // 2_000_000 / 2_002_000_000 ≈ 0.0999 %
  });
});

describe('remove liquidity', () => {
  it('floors both sides and the minimums', () => {
    const p = removePreview(pool, 1_000_001n, 100);
    expect(p.amount0).toBe(2_000_002n);
    expect(p.amount1).toBe(500_000n);
    expect(p.min0).toBe(1_980_001n);
    expect(p.min1).toBe(495_000n);
  });

  it('turns percent buttons into shares without rounding up', () => {
    expect(sharesForPercent(999n, 25)).toBe(249n);
    expect(sharesForPercent(999n, 100)).toBe(999n);
    expect(sharesForPercent(999n, 0)).toBe(0n);
  });

  it('computes the withdrawable amounts and the share', () => {
    expect(withdrawable(pool, 20_000_000n)).toEqual({ amount0: 40_000_000n, amount1: 10_000_000n });
    expect(shareBps(20_000_000n, pool.totalShares)).toBe(100);
    expect(shareBps(1n, '0')).toBe(0);
  });
});

describe('value in DEGEN', () => {
  it('doubles the DEGEN side of a DEGEN pool', () => {
    expect(
      valueInQuote(
        pool,
        { amount0: 40_000_000n, amount1: 10_000_000n },
        { decimals0: 6, decimals1: 6 },
      ),
    ).toBe('20');
  });

  it('needs prices for a token/token pool', () => {
    const tt = { denom0: 't/a', denom1: 't/b' };
    const amounts = { amount0: 1_500_000n, amount1: 2_000_000n };
    expect(valueInQuote(tt, amounts, { decimals0: 6, decimals1: 6 })).toBeNull();
    expect(
      valueInQuote(tt, amounts, { decimals0: 6, decimals1: 6 }, { price0: '2', price1: '0.25' }),
    ).toBe('3.5');
  });

  it('adds decimals exactly', () => {
    expect(addDec('0.1', '0.2')).toBe('0.3');
  });
});

describe('create pool', () => {
  it('locks MINIMUM_LIQUIDITY and refuses dust', () => {
    const p = createPreview(1_000_000n, 4_000_000n);
    expect(p).toEqual({ shares: 2_000_000n - 1000n, totalShares: 2_000_000n, locked: 1000n });
    expect(createPreview(1000n, 1000n)).toBeNull();
    expect(createPreview(0n, 5n)).toBeNull();
  });
});

describe('fee estimate', () => {
  const lp = 'amm/7';
  const full = { ...pool, lpDenom: lp, creator: 'maw1creator', createdAt: 1000 };
  const act = (over: Partial<Activity> & Pick<Activity, 'amounts'>): Activity => ({
    id: Math.random().toString(),
    height: 1,
    txHash: 'H',
    ts: 2000,
    kind: 'add_liquidity',
    summary: '',
    counterparty: null,
    app: 'swap',
    success: true,
    ...over,
  });

  it('reads deposits from add_liquidity activity', () => {
    const deposits = depositsFromActivity(
      [
        act({
          amounts: [
            { denom: TOKEN, amount: '400', dir: 'out' },
            { denom: DENOM.base, amount: '100', dir: 'out' },
            { denom: lp, amount: '200', dir: 'in' },
          ],
        }),
        act({ success: false, amounts: [{ denom: lp, amount: '5', dir: 'in' }] }),
        act({ kind: 'swap', amounts: [{ denom: lp, amount: '5', dir: 'in' }] }),
        act({ ts: 1000, amounts: [{ denom: lp, amount: '999000', dir: 'in' }] }),
      ],
      full,
      'maw1creator',
    );
    expect(deposits).toEqual([
      { amount0: 400n, amount1: 100n, shares: 200n, creation: false },
      { amount0: 0n, amount1: 0n, shares: 999000n, creation: true },
    ]);
  });

  it('is zero right after the deposit and grows with the invariant', () => {
    // Deposit 4000 TOKEN + 1000 DEGEN for 2000 shares into a pool of the same ratio (L = 1).
    const at = { ...pool, reserve0: '4000', reserve1: '1000', totalShares: '2000' };
    const dep = [{ amount0: 4000n, amount1: 1000n, shares: 2000n, creation: false }];
    expect(estimateAccruedFees(at, 2000n, dep)).toEqual({ fee0: 0n, fee1: 0n });
    // Swaps left fees: k grew from 4_000_000 to 4_410_000 (sqrt 2000 -> 2100), +5 %.
    const later = { ...at, reserve0: '4200', reserve1: '1050' };
    const f = estimateAccruedFees(later, 2000n, dep);
    // fee part = 1 - 2000/2100 of the withdrawable 4200 / 1050
    expect(f).toEqual({ fee0: 200n, fee1: 50n });
  });

  it('ignores a pure price move', () => {
    // Same k (4_000_000), different price: no fee.
    const at = { ...pool, reserve0: '8000', reserve1: '500', totalShares: '2000' };
    const dep = [{ amount0: 4000n, amount1: 1000n, shares: 2000n, creation: false }];
    expect(estimateAccruedFees(at, 2000n, dep)).toEqual({ fee0: 0n, fee1: 0n });
  });

  it('counts the creation deposit at L = 1 and needs deposits', () => {
    const at = { ...pool, reserve0: '4200', reserve1: '1050', totalShares: '2000' };
    expect(
      estimateAccruedFees(at, 1000n, [{ amount0: 0n, amount1: 0n, shares: 1000n, creation: true }]),
    ).toEqual({
      fee0: 100n,
      fee1: 25n,
    });
    expect(estimateAccruedFees(at, 1000n, [])).toBeNull();
    expect(
      estimateAccruedFees(at, 0n, [{ amount0: 1n, amount1: 1n, shares: 1n, creation: false }]),
    ).toBeNull();
  });
});

describe('market divergence', () => {
  // 4000 TOKEN / 1000 DEGEN: the pool prices TOKEN at 0.25 DEGEN.
  const p = { reserve0: '4000000000', reserve1: '1000000000' };
  it('is zero at the market price and measured in bps of it', () => {
    expect(marketDivergenceBps(p, 6, 6, '0.25', '1')).toBe(0);
    expect(marketDivergenceBps(p, 6, 6, '0.2', '1')).toBe(2500); // pool 25 % above the market
    expect(marketDivergenceBps(p, 6, 6, '0.5', '1')).toBe(5000); // pool 50 % below
    expect(marketDivergenceBps(p, 6, 6, null, '1')).toBeNull();
    expect(marketDivergenceBps(p, 6, 6, '0', '1')).toBeNull();
  });
});
