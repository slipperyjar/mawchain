/**
 * Stats worker vs a hand calculation (P06 DoD: risk metrics, windows and change match a manual
 * calculation). A synthetic launchpad token with known trades and balances is written straight
 * into the tables; every expected number is derived in the comments.
 *
 * Token: 6 decimals, supply 1 000 000 whole (10^12 base), creator C, created at height 100.
 * Blocks: 100 @ now−2h, 101 @ now−2h+1s, 102 @ now−2h+2s, 103 @ now−30m, 104 @ now−2m.
 * Trades (curve):            height  side  tokens  quote   price
 *   B1 (bundler, funder F)    100    buy    100     1.00   0.010
 *   B2 (bundler, funder F)    100    buy    100     1.00   0.010
 *   C  (creator)              100    buy     50     0.50   0.010
 *   S                         102    buy     50     0.55   0.011
 *   X                         103    buy     10     0.20   0.012
 *   C                         104    sell    20     0.25   0.0125
 * Balances: C 80, B1 100, B2 100, S 50, X 10, I 40 (I's first funder is C), the curve module
 * holds the rest (modules are not holders).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toBech32 } from '@degen/sdk/address';
import { MODULE_ADDRESS, createLogger, type Redis, type Sql } from '@degen/service-shared';
import { freshDb, freshRedis, hasIntegrationEnv } from '@degen/service-shared/testing';
import { createIndexerMetrics } from '../../src/metrics.ts';
import { StatsWorker } from '../../src/stats.ts';

const a = (n: number) => toBech32(new Uint8Array(20).fill(n));
const C = a(1),
  B1 = a(2),
  B2 = a(3),
  S = a(4),
  X = a(5),
  I = a(6),
  F = a(7);
const TA = toBech32(new Uint8Array(32).fill(8));
const DENOM = `t/${TA}`;
const W = 1_000_000n; // one whole token in base units

describe.skipIf(!hasIntegrationEnv)('stats worker: manual calculation', () => {
  let sql: Sql;
  let redis: Redis;
  const now = Date.parse('2026-12-01T12:00:00Z');
  const at = (ms: number) => new Date(now - ms);

  beforeAll(async () => {
    sql = await freshDb('indexer');
    redis = await freshRedis('indexer');
    const times: Record<number, Date> = {
      100: at(7_200_000),
      101: at(7_199_000),
      102: at(7_198_000),
      103: at(1_800_000),
      104: at(120_000),
    };
    for (const [h, t] of Object.entries(times))
      await sql`insert into blocks (height, hash, time, proposer, tx_count, gas_used, gas_wanted) values (${Number(h)}, ${`H${h}`}, ${t}, 'P', 1, 0, 0)`;
    await sql`insert into tokens (ta, denom, symbol, name, decimals, creator, origin, total_supply, created_height, created_at, status, last_price, ath_price, last_trade_at, bundlers)
      values (${TA}, ${DENOM}, 'TST', 'Test', 6, ${C}, 'launchpad', ${(1_000_000n * W).toString()}, 100, ${times[100] as Date}, 'curve', 0.0125, 0.0125, ${times[104] as Date}, ${[B1, B2]}::text[])`;
    await sql`insert into curves (ta, denom, creator, v_quote, v_token, r_quote, r_token, reserved_token, initial_real_token, progress_bps, created_height)
      values (${TA}, ${DENOM}, ${C}, 3003500000, 1000000000000, 3500000, 800000000000, 200000000000, 800000000000, 120, 100)`;
    const trades: Array<[number, number, string, 'buy' | 'sell', bigint, bigint, string]> = [
      [100, 0, B1, 'buy', 100n, 1_000_000n, '0.01'],
      [100, 1, B2, 'buy', 100n, 1_000_000n, '0.01'],
      [100, 2, C, 'buy', 50n, 500_000n, '0.01'],
      [102, 0, S, 'buy', 50n, 550_000n, '0.011'],
      [103, 0, X, 'buy', 10n, 200_000n, '0.012'],
      [104, 0, C, 'sell', 20n, 250_000n, '0.0125'],
    ];
    for (const [h, i, trader, side, tokens, quote, price] of trades) {
      const ts = times[h] as Date;
      await sql`select ensure_trades_partition(${ts})`;
      await sql`insert into trades (id, height, tx_index, event_index, tx_hash, ts, ta, venue, side, trader, token_amount, quote_amount, price, mcap)
        values (${`${h}:${i}:0`}, ${h}, ${i}, 0, ${`T${h}${i}`}, ${ts}, ${TA}, 'curve', ${side}, ${trader}, ${(tokens * W).toString()}, ${quote.toString()}, ${price}, 0)`;
    }
    const balances: Array<[string, bigint]> = [
      [C, 80n],
      [B1, 100n],
      [B2, 100n],
      [S, 50n],
      [X, 10n],
      [I, 40n],
    ];
    const held = balances.reduce((s, [, v]) => s + v, 0n) * W;
    balances.push([MODULE_ADDRESS.launchpad, 1_000_000n * W - held]);
    for (const [addr, v] of balances)
      await sql`insert into balances (address, denom, amount, updated_height) values (${addr}, ${DENOM}, ${addr === MODULE_ADDRESS.launchpad ? v.toString() : (v * W).toString()}, 104)`;
    for (const [addr, funder] of [
      [B1, F],
      [B2, F],
      [I, C],
      [S, null],
      [X, null],
      [C, null],
    ] as const)
      await sql`insert into address_meta (address, first_funder) values (${addr}, ${funder})`;
  });
  afterAll(async () => {
    await sql?.end();
    await redis?.quit();
  });

  it('boosts never change trending scores or stats (P12: boosts are display only)', async () => {
    const worker = new StatsWorker({
      sql,
      redis,
      log: createLogger('test', 'warn'),
      metrics: createIndexerMetrics(),
      intervalMs: 1000,
    });
    const before = (await worker.computeTokenStats([TA], now)).get(TA);
    expect(before).toBeDefined();
    // a huge, fresh boost: 10^9 DEGEN paid a minute ago
    await sql`insert into token_boosts (id, ta, payer, amount, height, ts, tx_hash)
      values ('104:9:0', ${TA}, ${X}, ${(10n ** 15n).toString()}, 104, ${at(60_000)}, 'TBOOST')`;
    try {
      const after = (await worker.computeTokenStats([TA], now)).get(TA);
      expect(after?.scores).toEqual(before?.scores);
      expect(after?.stats).toEqual(before?.stats);
    } finally {
      await sql`delete from token_boosts where id = '104:9:0'`;
    }
  });

  it('computes holders, risk, windows and change like the hand calculation', async () => {
    const worker = new StatsWorker({
      sql,
      redis,
      log: createLogger('test', 'warn'),
      metrics: createIndexerMetrics(),
      intervalMs: 1000,
    });
    const res = (await worker.computeTokenStats([TA], now)).get(TA);
    expect(res).toBeDefined();
    const s = res!.stats;
    // price = last trade 0.0125; mcap = 0.0125 × 1 000 000 = 12 500; liquidity = r_quote 3.5
    expect(s.priceQuote).toBe('0.0125');
    expect(s.mcapQuote).toBe('12500');
    expect(s.liquidityQuote).toBe('3.5');
    // holders: C, B1, B2, S, X, I (the curve module is not a holder)
    expect(s.holders).toBe(6);
    expect(s.risk).toEqual({
      // top10 = 380 of 1 000 000 → 0.038 %
      top10Pct: '0.038',
      // creator holds 80 → 0.008 %
      creatorPct: '0.008',
      // buyers at height ≤ 100 + 2 except the creator: B1, B2, S; they hold 250 → 0.025 %
      snipers: 3,
      snipersPct: '0.025',
      // I was funded by C and holds 40 → 0.004 %
      insidersPct: '0.004',
      // B1 + B2 bought 200 in the creation block → 0.02 %
      bundlePct: '0.02',
      creatorSold: true,
    });
    // h24: every trade; h1 starts at height 103 (first block ≥ now−1h); m5 at height 104
    expect(s.txns).toEqual({
      m5: { buys: 0, sells: 1 },
      h1: { buys: 1, sells: 1 },
      h6: { buys: 5, sells: 1 },
      h24: { buys: 5, sells: 1 },
    });
    // volume: 1 + 1 + 0.5 + 0.55 + 0.2 + 0.25 = 3.5; h1 0.2 + 0.25 = 0.45; m5 0.25
    expect(s.volumeQuote).toEqual({ m5: '0.25', h1: '0.45', h6: '3.5', h24: '3.5' });
    expect(s.makers).toEqual({ m5: 1, h1: 2, h6: 5, h24: 5 });
    // buy side: h24 1 + 1 + 0.5 + 0.55 + 0.2 = 3.25; h1 only X's 0.2; m5 holds the sell only
    expect(s.volumeBuyQuote).toEqual({ m5: '0', h1: '0.2', h6: '3.25', h24: '3.25' });
    expect(s.buyers).toEqual({ m5: 0, h1: 1, h6: 5, h24: 5 });
    expect(s.sellers).toEqual({ m5: 1, h1: 1, h6: 1, h24: 1 });
    // change: ref = last trade before the window, else the first inside it
    //   m5: 0.012 → 0.0125 = +4.1666 %; h1: 0.011 → 0.0125 = +13.6363 %; h6/h24: first trade 0.01 → +25 %
    expect(s.change).toEqual({ m5: '4.1666', h1: '13.6363', h6: '25', h24: '25' });
    expect(s.curve?.progressBps).toBe(120);
  });

  it('NFT collection windows: volume, sales and average-price change per 1h / 24h / 7d (P15)', async () => {
    const worker = new StatsWorker({
      sql,
      redis,
      log: createLogger('test', 'warn'),
      metrics: createIndexerMetrics(),
      intervalMs: 1000,
    });
    const COLL = toBech32(new Uint8Array(32).fill(9));
    const D = 1_000_000n; // one DEGEN
    await sql`insert into nft_collections (address, creator, symbol, name, description, max_supply, royalty_bps,
        royalty_recipient, transferable, admin_mint, created_height, created_at)
      values (${COLL}, ${C}, 'WIN', 'Windows', '', 10, 0, ${C}, true, false, 100, ${at(10 * 86_400_000)})`;
    // sales (price DEGEN, age): 4 @ 30m, 2 @ 90m, 3 @ 10h, 5 @ 30h, 6 @ 3d, 1 @ 9d
    const sales: Array<[bigint, number]> = [
      [4n, 1_800_000],
      [2n, 5_400_000],
      [3n, 36_000_000],
      [5n, 108_000_000],
      [6n, 3 * 86_400_000],
      [1n, 9 * 86_400_000],
    ];
    for (const [i, [p, age]] of sales.entries())
      await sql`insert into nft_sales (id, collection, nft_id, seller, buyer, price, royalty, fee, kind, height, ts, tx_hash)
        values (${`w${i}`}, ${COLL}, ${String(i + 1)}, ${S}, ${X}, ${(p * D).toString()}, 0, 0, 'listing', 100, ${at(age)}, ${`TW${i}`})`;
    const s = (await worker.computeCollectionStats([COLL], now)).get(COLL);
    expect(s?.windows).toEqual({
      // 1h: 4 (one sale); the hour before: 2 → avg 4 vs 2 = +100 %
      h1: { volume: (4n * D).toString(), sales: 1, changePct: '100' },
      // 24h: 4 + 2 + 3 = 9 over 3 (avg 3); the day before: 5 → 3 vs 5 = −40 %
      h24: { volume: (9n * D).toString(), sales: 3, changePct: '-40' },
      // 7d: 9 + 5 + 6 = 20 over 5 (avg 4); the week before: 1 → +300 %
      d7: { volume: (20n * D).toString(), sales: 5, changePct: '300' },
    });
    // the 24 h fields stay equal to the h24 window
    expect(s?.volume24h).toBe((9n * D).toString());
    expect(s?.sales24h).toBe(3);
    expect(s?.change24hPct).toBe('-40');
    expect(s?.volumeAll).toBe((21n * D).toString());
  });
});
