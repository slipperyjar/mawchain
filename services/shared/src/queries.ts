/**
 * Read queries shared by the API (REST) and the indexer workers (WS payloads), so a DTO looks the
 * same whichever path produced it.
 */
import type * as T from '@degen/types';
import type { Db } from './db.ts';
import {
  activityFromRow,
  blockFromRow,
  collectionFromRow,
  nftActivityFromRow,
  nftItemFromRow,
  poolFromRow,
  tokenWithStatsFromRow,
  tradeFromRow,
  type ActivityRow,
  type BlockRow,
  type CollectionRow,
  type NftActivityRow,
  type NftItemRow,
  type PoolRow,
  type TokenRow,
  type TradeRow,
} from './dto.ts';

// ------------------------------------------------------------------ cursors (02 §1.4)

export class BadCursorError extends Error {}

/** Opaque cursor: base64url(JSON array of the sort key of the last item). */
export const encodeCursor = (key: ReadonlyArray<string | number>): string =>
  Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');

export function decodeCursor<K extends Array<string | number>>(
  cursor: string | null | undefined,
  shape: ReadonlyArray<'s' | 'n'>,
): K | null {
  if (!cursor) return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (!Array.isArray(v) || v.length !== shape.length) throw new Error('shape');
    v.forEach((x, i) => {
      if (shape[i] === 'n' ? typeof x !== 'number' || !Number.isFinite(x) : typeof x !== 'string')
        throw new Error('type');
    });
    return v as K;
  } catch {
    throw new BadCursorError('cursor is invalid');
  }
}

/** Builds a Page from `limit + 1` rows. */
export function toPage<R, D>(
  rows: R[],
  limit: number,
  map: (r: R) => D,
  key: (r: R) => Array<string | number>,
): T.Page<D> {
  const more = rows.length > limit;
  const slice = more ? rows.slice(0, limit) : rows;
  const last = slice[slice.length - 1];
  return {
    items: slice.map(map),
    next: more && last !== undefined ? encodeCursor(key(last)) : null,
  };
}

// ------------------------------------------------------------------ tokens

/** `extra`: additional select columns, written with a leading comma (`db\`, x as sort_key\``). */
export const tokenSelect = (db: Db, extra?: ReturnType<Db>) => db`
  select t.ta, t.denom, t.symbol, t.name, t.decimals, t.description, t.image, t.image_sha256, t.socials,
    t.creator, primary_name(t.creator) as creator_name, t.origin, t.origin_chain, t.origin_address,
    t.total_supply, t.created_height, t.created_at, t.status,
    exists (select 1 from hidden h where h.kind = 'token' and h.id = t.ta) as hidden,
    exists (select 1 from verified v where v.kind = 'token' and v.id = t.ta) as verified,
    (select count(*) from comments cm
      where cm.ta = t.ta and cm.deleted_at is null
        and not exists (select 1 from hidden h where h.kind = 'comment' and h.id = cm.id::text)
        and not exists (select 1 from hidden h where h.kind = 'profile' and h.id = cm.author))::int as replies,
    (select count(distinct rp.reporter) from reports rp
      where rp.status = 'open' and rp.kind = 'token' and rp.target_id = t.ta and rp.reason = 'nsfw')::int as nsfw_reports,
    s.data as stats_data,
    c.progress_bps as c_progress_bps, c.v_quote as c_v_quote, c.v_token as c_v_token,
    c.r_quote as c_r_quote, c.r_token as c_r_token, c.complete as c_complete,
    c.graduated_pool_id as c_graduated_pool_id, c.graduated_at as c_graduated_at,
    c.creator_fees_accrued as c_creator_fees ${extra ?? db``}
  from tokens t
  left join token_stats s on s.ta = t.ta
  left join curves c on c.ta = t.ta`;

/** Tokens with stats, in the order of `tas` (unknown TAs are skipped). */
export async function fetchTokens(db: Db, tas: readonly string[]): Promise<T.TokenWithStats[]> {
  if (tas.length === 0) return [];
  const rows = await db<TokenRow[]>`${tokenSelect(db)} where t.ta in ${db(tas as string[])}`;
  const by = new Map(rows.map((r) => [r.ta, tokenWithStatsFromRow(r)]));
  return tas.map((ta) => by.get(ta)).filter((t): t is T.TokenWithStats => t !== undefined);
}

export async function fetchToken(db: Db, ta: string): Promise<T.TokenWithStats | null> {
  return (await fetchTokens(db, [ta]))[0] ?? null;
}

// ------------------------------------------------------------------ pools

export const poolSelect = (db: Db) => db`
  select p.id, p.denom0, p.denom1, p.reserve0, p.reserve1, p.fee_bps, p.lp_denom, p.total_shares,
    p.source, p.creator, p.created_at, ps.data as stats_data
  from pools p left join pool_stats ps on ps.pool_id = p.id`;

export async function fetchPools(db: Db, ids: readonly number[]): Promise<T.Pool[]> {
  if (ids.length === 0) return [];
  const rows = await db<PoolRow[]>`${poolSelect(db)} where p.id in ${db(ids as number[])}`;
  const by = new Map(rows.map((r) => [r.id, poolFromRow(r)]));
  return ids.map((id) => by.get(id)).filter((p): p is T.Pool => p !== undefined);
}

// ------------------------------------------------------------------ trades, activity

export const tradeSelect = (db: Db) => db`
  select tr.id, tr.height, tr.tx_index, tr.event_index, tr.tx_hash, tr.ts, tr.ta, tr.venue, tr.pool_id,
    tr.side, tr.trader, primary_name(tr.trader) as trader_name, tr.token_amount, tr.quote_amount,
    tr.price, tr.mcap, tr.app, tr.tags
  from trades tr`;

export async function fetchTradesByIds(db: Db, ids: readonly string[]): Promise<T.Trade[]> {
  if (ids.length === 0) return [];
  const rows = await db<TradeRow[]>`${tradeSelect(db)} where tr.id in ${db(ids as string[])}
    order by tr.height, tr.tx_index, tr.event_index`;
  return rows.map(tradeFromRow);
}

export async function fetchActivity(
  db: Db,
  keys: ReadonlyArray<{ address: string; id: string }>,
): Promise<Array<{ address: string; activity: T.Activity }>> {
  if (keys.length === 0) return [];
  const addresses = keys.map((k) => k.address);
  const ids = keys.map((k) => k.id);
  const rows = await db<Array<ActivityRow & { address: string }>>`
    select a.* from activity a
    join unnest(${addresses}::text[], ${ids}::text[]) as k(address, id)
      on a.address = k.address and a.id = k.id
    order by a.height, a.tx_index, a.id`;
  return rows.map((r) => ({ address: r.address, activity: activityFromRow(r) }));
}

// ------------------------------------------------------------------ NFT

export const collectionSelect = (db: Db) => db`
  select c.address, c.creator, primary_name(c.creator) as creator_name, c.symbol, c.name, c.description,
    c.image, c.royalty_bps, c.max_supply, c.minted, c.transferable, c.revealed, c.phases, c.phase_minted,
    exists (select 1 from hidden h where h.kind = 'collection' and h.id = c.address) as hidden,
    exists (select 1 from verified v where v.kind = 'collection' and v.id = c.address) as verified,
    s.data as stats_data, (select p.banner from nft_collection_profiles p where p.address = c.address) as banner
  from nft_collections c left join nft_collection_stats s on s.address = c.address`;

export async function fetchCollections(
  db: Db,
  addrs: readonly string[],
): Promise<T.NftCollection[]> {
  if (addrs.length === 0) return [];
  const rows = await db<
    CollectionRow[]
  >`${collectionSelect(db)} where c.address in ${db(addrs as string[])}`;
  const now = Date.now();
  const by = new Map(rows.map((r) => [r.address, collectionFromRow(r, now)]));
  return addrs.map((a) => by.get(a)).filter((c): c is T.NftCollection => c !== undefined);
}

/** Items with their active listing, best offer (item or collection) and last sale. */
export const nftItemSelect = (db: Db) => db`
  select i.collection, i.nft_id, i.num, i.owner, primary_name(i.owner) as owner_name, i.name, i.image,
    i.attributes, i.rarity_rank, i.last_sale, c.name as coll_name, c.minted as coll_minted,
    (select row_to_json(l) from (
       select id, collection, nft_id, seller, price::text, expires_at, created_at from nft_listings
       where collection = i.collection and nft_id = i.nft_id and active
         and (expires_at is null or expires_at > now())
       order by id desc limit 1) l) as listing,
    (select row_to_json(o) from (
       select id, kind, collection, nft_id, bidder, price_per_item::text, quantity, remaining, expires_at
       from nft_offers
       where collection = i.collection and active and remaining > 0
         and (expires_at is null or expires_at > now())
         and (nft_id = i.nft_id or kind = 'collection') and bidder <> i.owner
       order by price_per_item desc, id asc limit 1) o) as best_offer
  from nft_items i join nft_collections c on c.address = i.collection`;

export async function traitCounts(db: Db, collection: string): Promise<Record<string, number>> {
  const rows = await db<Array<{ trait_type: string; value: string; count: number }>>`
    select trait_type, value, count from nft_traits where collection = ${collection}`;
  return Object.fromEntries(rows.map((r) => [`${r.trait_type}\u0000${r.value}`, r.count]));
}

export async function itemsFromRows(db: Db, rows: NftItemRow[]): Promise<T.NftItem[]> {
  const cache = new Map<string, Record<string, number>>();
  const out: T.NftItem[] = [];
  for (const r of rows) {
    let counts = cache.get(r.collection);
    if (!counts) {
      counts = await traitCounts(db, r.collection);
      cache.set(r.collection, counts);
    }
    out.push(nftItemFromRow({ ...r, trait_counts: counts }));
  }
  return out;
}

export async function fetchNftActivity(db: Db, ids: readonly string[]): Promise<T.NftActivity[]> {
  if (ids.length === 0) return [];
  const rows = await db<
    NftActivityRow[]
  >`select * from nft_activity where id in ${db(ids as string[])}
    order by height, tx_index, event_index`;
  return rows.map(nftActivityFromRow);
}

// ------------------------------------------------------------------ explorer

export const blockSelect = (db: Db) => db`
  select b.height, b.hash, b.time, b.proposer, v.operator as proposer_operator, v.moniker as proposer_moniker,
    b.tx_count, b.gas_used
  from blocks b left join validators v on v.cons_address = b.proposer`;

export async function fetchBlock(db: Db, height: number): Promise<T.BlockSummary | null> {
  const [row] = await db<BlockRow[]>`${blockSelect(db)} where b.height = ${height}`;
  return row ? blockFromRow(row) : null;
}
