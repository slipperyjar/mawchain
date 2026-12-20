import { describe, expect, it } from 'vitest';
import * as indexer from '@degen/service-shared/calc';
import {
  applyTransfer,
  emptyPosition,
  foldTrades,
  positionView,
  reconcile,
  sumPositions,
  type TradeLike,
} from '../src/lib/position';

/** Deterministic pseudo-random fixtures (no Math.random: reproducible). */
function* lcg(seed: number) {
  let s = seed >>> 0;
  for (;;) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    yield s;
  }
}

function fixture(seed: number, n: number): TradeLike[] {
  const r = lcg(seed);
  const out: TradeLike[] = [];
  let held = 0n;
  for (let i = 0; i < n; i++) {
    const x = r.next().value as number;
    const sell = held > 0n && x % 3 === 0;
    const tokens = sell
      ? (held * BigInt((x % 100) + 1)) / 100n
      : BigInt((x % 5_000_000) + 1) * 1_000_000n;
    const quote = BigInt((x >>> 8) % 900_000_000) + 1_000n;
    held = sell ? held - tokens : held + tokens;
    out.push({
      id: `${100 + i}:${x % 7}:${i % 3}`,
      side: sell ? 'sell' : 'buy',
      tokenAmount: tokens.toString(),
      quoteAmount: quote.toString(),
    });
  }
  return out;
}

function indexerFold(trades: TradeLike[]) {
  let p = indexer.emptyPosition();
  for (const t of trades)
    p =
      t.side === 'buy'
        ? indexer.applyBuy(p, BigInt(t.tokenAmount), BigInt(t.quoteAmount))
        : indexer.applySell(p, BigInt(t.tokenAmount), BigInt(t.quoteAmount));
  return p;
}

describe('position fold', () => {
  it.each([1, 7, 42, 1337, 9001])('matches the indexer on fixture %i', (seed) => {
    const trades = fixture(seed, 60);
    const mine = foldTrades([...trades].reverse()); // any input order
    const ref = indexerFold(trades);
    expect(mine).toEqual(ref);
    expect(positionView(mine, '0.0001', 6).avgCost).toBe(indexer.avgCost(ref, 6));
  });

  it('drops duplicates and folds pending trades last', () => {
    const t: TradeLike[] = [
      { id: '10:0:0', side: 'buy', tokenAmount: '100', quoteAmount: '50' },
      { id: 'pending:1', side: 'sell', tokenAmount: '50', quoteAmount: '40' },
      { id: '10:0:0', side: 'buy', tokenAmount: '100', quoteAmount: '50' },
      { id: '11:0:0', side: 'buy', tokenAmount: '100', quoteAmount: '70' },
    ];
    const p = foldTrades(t);
    expect(p.balance).toBe(150n);
    expect(p.buys).toBe(2);
    // sell after both buys: removes 50/200 of 120 cost = 30
    expect(p.cost).toBe(90n);
    expect(p.realized).toBe(10n);
  });

  it('reconciles to the chain balance like an indexer transfer', () => {
    const p = foldTrades([{ id: '1:0:0', side: 'buy', tokenAmount: '1000', quoteAmount: '100' }]);
    expect(reconcile(p, 1500n)).toEqual(applyTransfer(p, 500n));
    expect(reconcile(p, 500n).cost).toBe(50n);
    expect(reconcile(p, null)).toBe(p);
    const ref = indexer.applyTransfer(
      indexerFold([{ id: '1:0:0', side: 'buy', tokenAmount: '1000', quoteAmount: '100' }]),
      -500n,
    );
    expect(reconcile(p, 500n)).toEqual(ref);
  });

  it('computes value, PnL and percents in BigInt', () => {
    // 2 whole tokens (6 decimals) for 10 DEGEN, price now 7.5 DEGEN per token
    const p = foldTrades([
      { id: '1:0:0', side: 'buy', tokenAmount: '2000000', quoteAmount: '10000000' },
    ]);
    const v = positionView(p, '7.5', 6);
    expect(v.value).toBe(15_000_000n);
    expect(v.unrealized).toBe(5_000_000n);
    expect(v.unrealizedPct).toBe('50');
    expect(v.avgCost).toBe('5');
    expect(positionView(emptyPosition(), '1', 6).unrealizedPct).toBeNull();
  });

  it('sums wallets', () => {
    const a = foldTrades([{ id: '1:0:0', side: 'buy', tokenAmount: '10', quoteAmount: '5' }]);
    const b = foldTrades([{ id: '2:0:0', side: 'buy', tokenAmount: '30', quoteAmount: '9' }]);
    const s = sumPositions([a, b]);
    expect(s.balance).toBe(40n);
    expect(s.cost).toBe(14n);
    expect(s.buys).toBe(2);
  });
});
