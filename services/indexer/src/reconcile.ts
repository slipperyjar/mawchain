/**
 * Reconcile (P06 §6, `pnpm indexer:reconcile`): compares the indexer's DB with chain REST at the
 * indexer's own height (gRPC-gateway `x-cosmos-block-height`), inside one repeatable-read DB
 * snapshot, so a running indexer does not cause false alarms. Checked: balances of every known
 * address (or a sample), tokens (supply), curves, pools, names, NFT owners, active listings.
 * Exit code 1 when anything differs.
 */
import {
  MODULE_ADDRESS,
  RestError,
  restGet,
  restGetAll,
  type Logger,
  type Sql,
} from '@degen/service-shared';

export interface Mismatch {
  kind: string;
  id: string;
  field: string;
  db: string;
  chain: string;
}

export interface ReconcileReport {
  height: number;
  checked: Record<string, number>;
  mismatches: Mismatch[];
}

interface Opts {
  sql: Sql;
  restUrl: string;
  log: Logger;
  /** Check at most this many addresses (random sample); 0 = all. */
  sample?: number;
  concurrency?: number;
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++] as T);
    }),
  );
}

const S = (v: unknown) => (v === null || v === undefined ? '' : String(v));

export async function runReconcile(o: Opts): Promise<ReconcileReport> {
  const { restUrl, log } = o;
  const conc = o.concurrency ?? 16;
  const mismatches: Mismatch[] = [];
  const checked: Record<string, number> = {};
  const diff = (kind: string, id: string, field: string, db: unknown, chain: unknown) => {
    if (S(db) !== S(chain)) mismatches.push({ kind, id, field, db: S(db), chain: S(chain) });
  };
  let height = 0;
  await o.sql.begin('isolation level repeatable read read only', async (tx) => {
    const [st] = await tx<Array<{ height: number }>>`select height from indexer_state where id = 1`;
    height = st?.height ?? 0;
    if (height <= 0) throw new Error('indexer has not processed any block yet');
    const at = { height };
    log.info({ height }, 'reconciling at indexer height');

    // ---------------------------------------------------------------- balances
    const addrs = (
      o.sample
        ? await tx<
            Array<{ address: string }>
          >`select address from address_meta order by random() limit ${o.sample}`
        : await tx<Array<{ address: string }>>`select address from address_meta`
    ).map((r) => r.address);
    const dbBal = new Map<string, Map<string, string>>();
    const rows = await tx<Array<{ address: string; denom: string; amount: string }>>`
      select address, denom, amount::text from balances where address = any(${addrs}::text[]) and amount <> 0`;
    for (const r of rows) {
      const m = dbBal.get(r.address) ?? new Map<string, string>();
      m.set(r.denom, r.amount);
      dbBal.set(r.address, m);
    }
    await pool(addrs, conc, async (a) => {
      const chain = await restGetAll<{ denom: string; amount: string }>(
        restUrl,
        `/cosmos/bank/v1beta1/balances/${a}`,
        'balances',
        at,
      );
      const mine = dbBal.get(a) ?? new Map<string, string>();
      const denoms = new Set([...mine.keys(), ...chain.map((c) => c.denom)]);
      for (const d of denoms)
        diff('balance', a, d, mine.get(d) ?? '0', chain.find((c) => c.denom === d)?.amount ?? '0');
    });
    checked.addresses = addrs.length;

    // ---------------------------------------------------------------- tokens and curves
    const tokens = await restGetAll<{ ta: string; total_supply: string; symbol: string }>(
      restUrl,
      '/degen/token/v1/tokens',
      'tokens',
      at,
    );
    const dbTokens = new Map(
      (
        await tx<
          Array<{ ta: string; total_supply: string; symbol: string }>
        >`select ta, total_supply::text, symbol from tokens`
      ).map((t) => [t.ta, t]),
    );
    for (const t of tokens) {
      const m = dbTokens.get(t.ta);
      if (!m) diff('token', t.ta, 'exists', 'missing', 'present');
      else {
        diff('token', t.ta, 'total_supply', m.total_supply, t.total_supply);
        diff('token', t.ta, 'symbol', m.symbol, t.symbol);
      }
    }
    if (dbTokens.size !== tokens.length) diff('token', '*', 'count', dbTokens.size, tokens.length);
    checked.tokens = tokens.length;

    const curves = await restGetAll<Record<string, string | boolean>>(
      restUrl,
      '/degen/launchpad/v1/curves',
      'curves',
      at,
    );
    const dbCurves = new Map(
      (
        await tx<Array<Record<string, string | boolean | null>>>`
          select ta, v_quote::text, v_token::text, r_quote::text, r_token::text, reserved_token::text, complete,
            creator_fees_accrued::text, graduated_pool_id::text from curves`
      ).map((c) => [String(c.ta), c]),
    );
    for (const c of curves) {
      const m = dbCurves.get(String(c.ta));
      if (!m) {
        diff('curve', String(c.ta), 'exists', 'missing', 'present');
        continue;
      }
      for (const f of [
        'v_quote',
        'v_token',
        'r_quote',
        'r_token',
        'reserved_token',
        'creator_fees_accrued',
      ])
        diff('curve', String(c.ta), f, m[f], c[f] ?? '0');
      diff('curve', String(c.ta), 'complete', m.complete === true, c.complete === true);
      if (c.complete === true)
        diff('curve', String(c.ta), 'graduated_pool_id', m.graduated_pool_id, c.graduated_pool_id);
    }
    checked.curves = curves.length;

    // ---------------------------------------------------------------- pools
    const pools = await restGetAll<Record<string, string | number>>(
      restUrl,
      '/degen/amm/v1/pools',
      'pools',
      at,
    );
    const dbPools = new Map(
      (
        await tx<
          Array<{
            id: number;
            reserve0: string;
            reserve1: string;
            total_shares: string;
            denom0: string;
            denom1: string;
          }>
        >`
          select id, reserve0::text, reserve1::text, total_shares::text, denom0, denom1 from pools`
      ).map((p) => [String(p.id), p]),
    );
    for (const p of pools) {
      const m = dbPools.get(String(p.id));
      if (!m) {
        diff('pool', String(p.id), 'exists', 'missing', 'present');
        continue;
      }
      diff('pool', String(p.id), 'reserve0', m.reserve0, p.reserve0);
      diff('pool', String(p.id), 'reserve1', m.reserve1, p.reserve1);
      diff('pool', String(p.id), 'total_shares', m.total_shares, p.total_shares);
      diff(
        'pool',
        String(p.id),
        'denoms',
        `${m.denom0},${m.denom1}`,
        `${S(p.denom0)},${S(p.denom1)}`,
      );
    }
    checked.pools = pools.length;

    // ---------------------------------------------------------------- names
    const names = await tx<Array<{ name: string; owner: string; expires_at: Date }>>`
      select name, owner, expires_at from names where expires_at > now() - interval '25 days'`;
    await pool(names, conc, async (n) => {
      try {
        const r = await restGet<{ record?: { owner?: string; expires_at?: string } }>(
          restUrl,
          `/degen/names/v1/names/${n.name}`,
          at,
        );
        diff('name', n.name, 'owner', n.owner, r.record?.owner);
        diff(
          'name',
          n.name,
          'expires_at',
          n.expires_at.getTime(),
          Date.parse(S(r.record?.expires_at)),
        );
      } catch (e) {
        if (e instanceof RestError && e.status === 404)
          diff('name', n.name, 'exists', 'present', 'missing');
        else throw e;
      }
    });
    checked.names = names.length;

    // ---------------------------------------------------------------- NFT owners, listings
    const items = await tx<
      Array<{ collection: string; nft_id: string; owner: string; escrow: boolean }>
    >`
      select collection, nft_id, owner, escrow from nft_items ${o.sample ? tx`order by random() limit ${o.sample}` : tx``}`;
    await pool(items, conc, async (it) => {
      const r = await restGet<{ owner?: string }>(
        restUrl,
        `/cosmos/nft/v1beta1/owner/${it.collection}/${it.nft_id}`,
        at,
      );
      diff(
        'nft',
        `${it.collection}/${it.nft_id}`,
        'owner',
        it.escrow ? MODULE_ADDRESS.nftmarket : it.owner,
        r.owner,
      );
    });
    checked.nfts = items.length;

    const listings = await tx<Array<{ id: number; price: string; seller: string }>>`
      select id, price::text, seller from nft_listings where active and (expires_at is null or expires_at > now())`;
    await pool(listings, conc, async (l) => {
      try {
        const r = await restGet<{ listing?: { price?: string; seller?: string } }>(
          restUrl,
          `/degen/nftmarket/v1/listings/${l.id}`,
          at,
        );
        diff('listing', String(l.id), 'price', l.price, r.listing?.price);
        diff('listing', String(l.id), 'seller', l.seller, r.listing?.seller);
      } catch (e) {
        if (e instanceof RestError && e.status === 404)
          diff('listing', String(l.id), 'exists', 'active', 'missing');
        else throw e;
      }
    });
    checked.listings = listings.length;
  });
  return { height, checked, mismatches };
}
