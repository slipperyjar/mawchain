/**
 * Calculation rules against hand-computed numbers (P06 DoD: candles, PnL and prices match a manual
 * calculation). Every expected value below is worked out in the comment next to it.
 */
import { describe, expect, it } from 'vitest';
import {
  addDec,
  ammTrade,
  applyBuy,
  applySell,
  applyTransfer,
  avgCost,
  bucketStart,
  cmpDec,
  curveTrade,
  emptyPosition,
  foldCandle,
  mergeCandle,
  mulDec,
  pct,
  pctChange,
  priceOf,
  pulseColumn,
  quoteDec,
  trendingScore,
  valueOf,
  valueQuoteBase,
  type CandleAcc,
} from '../src/calc.ts';

const D = 6; // token decimals in the scenario (launchpad tokens use 6 like udegen)

describe('prices', () => {
  it('priceOf: DEGEN per whole token', () => {
    // 2 DEGEN (2_000_000 udegen) for 4 whole tokens (4_000_000 base) → 0.5
    expect(priceOf(2_000_000n, 4_000_000n, D)).toBe('0.5');
    // 1 udegen for 3 whole tokens → 0.000001 / 3 = 0.000000333333333333 (18 digits, truncated)
    expect(priceOf(1n, 3_000_000n, D)).toBe('0.000000333333333333');
    expect(priceOf(5n, 0n, D)).toBe('0');
  });

  it('curve trade: trader side for amounts, curve side for the price', () => {
    // buy: paid 1.01 DEGEN gross, 1.00 net into the curve, got 10 tokens → price 0.1
    const buy = curveTrade(
      { side: 'buy', tokenAmount: 10_000_000n, quoteGross: 1_010_000n, quoteNet: 1_000_000n },
      D,
    );
    expect(buy.quoteAmount).toBe(1_010_000n);
    expect(buy.price).toBe('0.1');
    // sell: 1.00 DEGEN left the curve, 0.99 to the trader, 10 tokens in → price 0.1
    const sell = curveTrade(
      { side: 'sell', tokenAmount: 10_000_000n, quoteGross: 1_000_000n, quoteNet: 990_000n },
      D,
    );
    expect(sell.quoteAmount).toBe(990_000n);
    expect(sell.price).toBe('0.1');
  });

  it('AMM hop: price excludes the pool fee; token/token hops are not trades', () => {
    const dec = (d: string) => (d === 't/x' ? D : null);
    // buy: 1.003 DEGEN in, fee 0.003 → 1.0 for 2 tokens → 0.5
    const b = ammTrade(
      {
        denomIn: 'udegen',
        amountIn: 1_003_000n,
        denomOut: 't/x',
        amountOut: 2_000_000n,
        feeAmount: 3_000n,
      },
      'udegen',
      dec,
    );
    expect(b).toMatchObject({ side: 'buy', quoteAmount: 1_003_000n, price: '0.5' });
    // sell: 2.006 tokens in, fee 0.006 → 2.0 tokens for 1 DEGEN → 0.5
    const s = ammTrade(
      {
        denomIn: 't/x',
        amountIn: 2_006_000n,
        denomOut: 'udegen',
        amountOut: 1_000_000n,
        feeAmount: 6_000n,
      },
      'udegen',
      dec,
    );
    expect(s).toMatchObject({ side: 'sell', quoteAmount: 1_000_000n, price: '0.5' });
    expect(
      ammTrade(
        { denomIn: 't/x', amountIn: 1n, denomOut: 't/y', amountOut: 1n, feeAmount: 0n },
        'udegen',
        dec,
      ),
    ).toBeNull();
  });

  it('values and percents', () => {
    // 0.5 DEGEN × 3 whole tokens = 1.5
    expect(valueOf('0.5', 3_000_000n, D)).toBe('1.5');
    expect(valueQuoteBase('0.5', 3_000_000n, D)).toBe(1_500_000n);
    expect(quoteDec(1_234_567n)).toBe('1.234567');
    // 1 of 3 = 33.3333 %
    expect(pct(1n, 3n)).toBe('33.3333');
    expect(pct(1n, 0n)).toBe('0');
    // 0.08 → 0.1 = +25 %; 0.1 → 0.08 = −20 %
    expect(pctChange('0.08', '0.1')).toBe('25');
    expect(pctChange('0.1', '0.08')).toBe('-20');
    expect(pctChange('0', '1')).toBe('0');
    expect(addDec('0.1', '0.2')).toBe('0.3');
    expect(mulDec('0.5', '0.5')).toBe('0.25');
    expect(cmpDec('0.10', '0.1')).toBe(0);
  });
});

describe('PnL (average cost, transfers in at zero cost)', () => {
  it('buy, buy, partial sell, transfer in, sell all', () => {
    let p = emptyPosition();
    // buy 10 tokens for 1 DEGEN, then 10 tokens for 3 DEGEN → balance 20, cost 4 DEGEN, avg 0.2
    p = applyBuy(p, 10_000_000n, 1_000_000n);
    p = applyBuy(p, 10_000_000n, 3_000_000n);
    expect(p.balance).toBe(20_000_000n);
    expect(p.cost).toBe(4_000_000n);
    expect(avgCost(p, D)).toBe('0.2');
    // sell 5 for 2.5 DEGEN: removed cost = 4 × 5/20 = 1 → realized +1.5, cost 3, balance 15
    p = applySell(p, 5_000_000n, 2_500_000n);
    expect(p.realized).toBe(1_500_000n);
    expect(p.cost).toBe(3_000_000n);
    expect(p.balance).toBe(15_000_000n);
    // receive 5 tokens by transfer: zero cost, flagged → balance 20, cost 3, avg 0.15
    p = applyTransfer(p, 5_000_000n);
    expect(p.transferIn).toBe(true);
    expect(avgCost(p, D)).toBe('0.15');
    // sell all 20 for 2 DEGEN: removed cost 3 → realized 1.5 + (2 − 3) = 0.5
    p = applySell(p, 20_000_000n, 2_000_000n);
    expect(p.realized).toBe(500_000n);
    expect(p.cost).toBe(0n);
    expect(p.balance).toBe(0n);
    expect(p.bought).toBe(4_000_000n);
    expect(p.sold).toBe(4_500_000n);
    expect([p.buys, p.sells]).toEqual([2, 2]);
  });

  it('transfer out takes its share of cost without realizing PnL', () => {
    let p = applyBuy(emptyPosition(), 10_000_000n, 1_000_000n);
    // send 4 of 10 away: cost 1 × 4/10 = 0.4 leaves with them → cost 0.6, realized 0
    p = applyTransfer(p, -4_000_000n);
    expect(p.cost).toBe(600_000n);
    expect(p.realized).toBe(0n);
    expect(avgCost(p, D)).toBe('0.1');
  });

  it('cost removal floors (rounding never invents profit for the seller)', () => {
    // cost 10 udegen for 3 tokens; sell 1: removed = floor(10 × 1/3) = 3 → remaining cost 7
    let p = applyBuy(emptyPosition(), 3n, 10n);
    p = applySell(p, 1n, 0n);
    expect(p.cost).toBe(7n);
    expect(p.realized).toBe(-3n);
  });
});

describe('candles', () => {
  it('folds trades into OHLCV and merges with a stored candle', () => {
    const t0 = 1_765_190_400_000; // a minute boundary
    expect(bucketStart(t0 + 59_999, '1m')).toBe(t0);
    expect(bucketStart(t0 + 60_000, '1m')).toBe(t0 + 60_000);
    expect(bucketStart(t0 + 14_999, '15s')).toBe(t0);
    // trades in one minute: 0.10 (vol 1), 0.12 (vol 2), 0.09 (vol 0.5), 0.11 (vol 1.5)
    let c: CandleAcc | undefined;
    for (const [price, vol] of [
      ['0.10', '1'],
      ['0.12', '2'],
      ['0.09', '0.5'],
      ['0.11', '1.5'],
    ] as const)
      c = foldCandle(c, t0, price, vol);
    expect(c).toEqual({ t: t0, o: '0.10', h: '0.12', l: '0.09', c: '0.11', v: '5', n: 4 });
    // the next block adds 0.13 (vol 1) to the same bucket
    const fresh = foldCandle(undefined, t0, '0.13', '1');
    expect(mergeCandle(c, fresh)).toEqual({
      t: t0,
      o: '0.10',
      h: '0.13',
      l: '0.09',
      c: '0.13',
      v: '6',
      n: 5,
    });
  });
});

describe('trending and pulse', () => {
  it('trending score follows the P06 formula', () => {
    // young token: 0.35·ln(1+100) + 0.25·ln(1+10) + 0.25·ln(1+5) + 0.15·50/100
    const s = trendingScore({
      volumeQuote: '100',
      txns: 10,
      makers: 5,
      changePct: '50',
      ageMs: 3_600_000,
    });
    const want = 0.35 * Math.log1p(100) + 0.25 * Math.log1p(10) + 0.25 * Math.log1p(5) + 0.075;
    expect(s).toBeCloseTo(want, 12);
    // change clamps to 200 %, age 26 h → penalty min(1.5, (26 − 6) × 0.05) = 1.0
    const old = trendingScore({
      volumeQuote: '0',
      txns: 0,
      makers: 0,
      changePct: '900',
      ageMs: 26 * 3_600_000,
    });
    expect(old).toBeCloseTo(0.15 * 2 - 1, 12);
  });

  it('pulse columns', () => {
    const now = 10 * 3_600_000;
    const base = {
      onCurve: true,
      progressBps: 1000,
      createdAt: now - 30 * 60_000,
      graduatedAt: null,
      hidden: false,
    };
    expect(pulseColumn(base, now)).toBe('new');
    expect(pulseColumn({ ...base, createdAt: now - 61 * 60_000 }, now)).toBeNull();
    expect(pulseColumn({ ...base, progressBps: 6000 }, now)).toBe('stretch');
    expect(pulseColumn({ ...base, onCurve: false, graduatedAt: now - 3_600_000 }, now)).toBe(
      'migrated',
    );
    expect(
      pulseColumn({ ...base, onCurve: false, graduatedAt: now - 25 * 3_600_000 }, now),
    ).toBeNull();
    expect(pulseColumn({ ...base, hidden: true }, now)).toBeNull();
  });
});
