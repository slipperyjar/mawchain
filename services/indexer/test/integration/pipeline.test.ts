/**
 * Fixture pipeline (P06 §6): recorded localnets are replayed through the real processors and the
 * stats worker; the resulting tables are compared with reviewed snapshots. A snapshot diff is a
 * behaviour change: review it, then update with `vitest -u`.
 *   e2e        P05 SDK e2e: token launch, curve trades, graduation, AMM swap, NFT mint/list/sale, names
 *   nft-names  `make -C chain smoke-nft-names`: phases, allowlist, offers, collection offers,
 *              soulbound badge, name records, primary name, renewals
 * Re-record with `pnpm --filter @degen/service-indexer fixtures:record -- --name <name>`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, freshRedis, hasIntegrationEnv } from '@degen/service-shared/testing';
import type { Redis, Sql } from '@degen/service-shared';
import { readFixture, replayFixture, type ReplayResult } from '../../src/fixture.ts';

describe.skipIf(!hasIntegrationEnv).each(['e2e', 'nft-names'])('fixture pipeline: %s', (name) => {
  let sql: Sql;
  let redis: Redis;
  let res: ReplayResult;

  beforeAll(async () => {
    process.env.DEGEN_ENV = 'local';
    sql = await freshDb('indexer');
    redis = await freshRedis('indexer');
    res = await replayFixture(sql, redis, await readFixture(name));
  });
  afterAll(async () => {
    await sql?.end();
    await redis?.quit();
  });

  it('indexes every block and tx', async () => {
    const [s] = await sql<
      Array<{ height: number; genesis_loaded: boolean }>
    >`select height, genesis_loaded from indexer_state`;
    expect(s).toEqual({ height: res.height, genesis_loaded: true });
    const [b] = await sql<Array<{ n: number }>>`select count(*)::int as n from blocks`;
    expect(b?.n).toBe(res.blocks);
  });

  it('matches the reviewed table snapshot', async () => {
    const q = async (text: string) => sql.unsafe(text);
    const snapshot = {
      counts: Object.fromEntries(
        await Promise.all(
          [
            'txs',
            'tx_msgs',
            'events_raw',
            'balances',
            'address_meta',
            'tokens',
            'curves',
            'pools',
            'pool_swaps',
            'liquidity_events',
            'trades',
            'candles',
            'positions',
            'token_stats',
            'nft_collections',
            'nft_items',
            'nft_listings',
            'nft_sales',
            'nft_activity',
            'names',
            'name_registrations',
            'activity',
            'validator_signing',
          ].map(
            async (t) =>
              [
                t,
                Number((await sql.unsafe(`select count(*)::int as n from ${t}`))[0]?.n ?? 0),
              ] as const,
          ),
        ),
      ),
      tokens: await q(
        `select ta, symbol, origin, status, total_supply::text, last_price::text, ath_price::text, creator from tokens order by ta`,
      ),
      curves: await q(
        `select ta, v_quote::text, v_token::text, r_quote::text, r_token::text, progress_bps, complete, graduated_pool_id, creator_fees_accrued::text from curves order by ta`,
      ),
      pools: await q(
        `select id, denom0, denom1, reserve0::text, reserve1::text, total_shares::text from pools order by id`,
      ),
      trades: await q(
        `select id, ta, venue, side, trader, token_amount::text, quote_amount::text, price::text, mcap::text, app, tags from trades order by height, tx_index, event_index`,
      ),
      positions: await q(
        `select address, ta, balance::text, cost_basis_quote::text as cost, realized_pnl_quote::text as realized, bought_quote::text as bought, sold_quote::text as sold, buys, sells, transfer_in from positions order by address, ta`,
      ),
      candles1m: await q(
        `select subject, t, o::text, h::text, l::text, c::text, v::text, n from candles where tf = '1m' order by subject, t`,
      ),
      supply: await q(
        `select denom, count(*)::int as holders, sum(amount)::text as total from balances where amount > 0 group by denom order by denom`,
      ),
      nftItems: await q(
        `select collection, nft_id, owner, escrow, metadata_status from nft_items order by collection, num`,
      ),
      nftActivity: await q(
        `select id, kind, nft_id, from_addr, to_addr, price::text from nft_activity order by height, tx_index, event_index, id`,
      ),
      names: await q(`select name, owner, expires_at, records from names order by name`),
      primaryNames: await q(`select address, name from name_primary order by address`),
      nftOffers: await q(
        `select id, kind, collection, nft_id, bidder, price_per_item::text, quantity, remaining, active from nft_offers order by id`,
      ),
      nftSales: await q(
        `select id, nft_id, seller, buyer, price::text, royalty::text, fee::text, kind from nft_sales order by height, id`,
      ),
      collections: await q(
        `select address, minted, revealed, metadata_frozen, phases, phase_minted, proceeds::text from nft_collections order by address`,
      ),
      activityKinds: await q(
        `select kind, count(*)::int as n from activity group by kind order by kind`,
      ),
      tokenStats: (await q(`select ta, data from token_stats order by ta`)).map((r) => ({
        ta: r.ta,
        stats: r.data,
      })),
    };
    await expect(JSON.stringify(snapshot, null, 2)).toMatchFileSnapshot(
      `../fixtures/${name}.snapshot.json`,
    );
  });
});
