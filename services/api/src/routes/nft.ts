/** NFT collections, items, traits, activity, offers, drops (02 §3). */
import { DENOM } from '@degen/config';
import { z } from 'zod';
import { cleanText } from '@degen/sdk/core';
import type * as T from '@degen/types';
import {
  activePhaseIndex,
  collectionFromRow,
  collectionSelect,
  decodeCursor,
  encodeCursor,
  itemsFromRows,
  nftActivityFromRow,
  nftItemSelect,
  normAmount,
  offerFromRow,
  pct,
  toPage,
  type CollectionRow,
  type NftActivityRow,
  type NftItemRow,
  type OfferRow,
} from '@degen/service-shared';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { badRequest, forbidden, notFound } from '../errors.ts';
import {
  isModerator,
  requireSession,
  zAccount,
  zCollection,
  zCursor,
  zFlag,
  zLimit,
} from '../guards.ts';
import { mediaShaOf } from '../media.ts';

/** Sort keys go through numeric so the keyset works for prices (nulls last via sentinels). */
const BIG = '1000000000000000000000000000000000000000';
/** One display coin in base units, for the trending score (ranking only, never money). */
const UNIT = (10n ** BigInt(DENOM.exponent)).toString();
const HOUR = 3_600_000;
const HISTORY = {
  '1h': { step: HOUR, points: 168 },
  '1d': { step: 24 * HOUR, points: 90 },
} as const;

export async function nftRoutes(app: App, d: Deps): Promise<void> {
  const { sql } = d;
  const exists = async (addr: string) => {
    const [c] = await sql<
      Array<{ address: string }>
    >`select address from nft_collections where address = ${addr}`;
    if (!c) throw notFound('collection not found');
  };

  app.get(
    '/nft/collections',
    {
      schema: {
        tags: ['nft'],
        querystring: z.object({
          sort: z.enum(['volume24h', 'floor', 'new', 'trending']).default('volume24h'),
          window: S.NftWindowSchema.default('h24'),
          creator: zAccount.optional(),
          verified: zFlag,
          cursor: zCursor,
          limit: zLimit(50, 200),
          includeHidden: zFlag,
        }),
        response: { 200: S.pageOf(S.NftCollectionSchema) },
      },
    },
    async (req) => {
      const withHidden = req.query.includeHidden === '1' && (await isModerator(d, req));
      const key = {
        volume24h: sql`coalesce(s.volume_h24, 0)`,
        floor: sql`-coalesce(s.floor, ${BIG}::numeric)`,
        new: sql`c.created_height::numeric`,
        // same score as the indexer's 24 h trending, over the requested window (P15)
        trending: sql`(ln(1 + coalesce((s.data->'windows'->${req.query.window}->>'volume')::numeric, 0) / ${UNIT}::numeric)
          + 0.5 * ln(1 + coalesce((s.data->'windows'->${req.query.window}->>'sales')::numeric, 0)))`,
      }[req.query.sort];
      const cur = decodeCursor<[string, string]>(req.query.cursor, ['s', 's']);
      const rows = await sql<Array<CollectionRow & { sort_key: string }>>`
        select x.* from (
          select c.address, c.creator, primary_name(c.creator) as creator_name, c.symbol, c.name, c.description,
            c.image, c.royalty_bps, c.max_supply, c.minted, c.transferable, c.revealed, c.phases, c.phase_minted,
            exists (select 1 from hidden h where h.kind = 'collection' and h.id = c.address) as hidden,
            exists (select 1 from verified v where v.kind = 'collection' and v.id = c.address) as verified,
            s.data as stats_data, (select p.banner from nft_collection_profiles p where p.address = c.address) as banner,
            (${key})::text as sort_key, ${key} as k
          from nft_collections c left join nft_collection_stats s on s.address = c.address
          ${req.query.creator ? sql`where c.creator = ${req.query.creator}` : sql``}) x
        where true ${withHidden ? sql`` : sql`and not x.hidden`}
          ${req.query.verified === '1' ? sql`and x.verified` : sql``}
          ${cur ? sql`and (x.k, x.address) < (${cur[0]}::numeric, ${cur[1]})` : sql``}
        order by x.k desc, x.address desc limit ${req.query.limit + 1}`;
      const now = Date.now();
      return toPage(
        rows,
        req.query.limit,
        (r) => collectionFromRow(r, now),
        (r) => [r.sort_key, r.address],
      );
    },
  );

  app.get(
    '/nft/collections/:addr',
    {
      schema: {
        tags: ['nft'],
        params: z.object({ addr: zCollection }),
        response: { 200: S.NftCollectionSchema },
      },
    },
    async (req) => {
      const [r] = await sql<
        CollectionRow[]
      >`${collectionSelect(sql)} where c.address = ${req.params.addr}`;
      if (!r) throw notFound('collection not found');
      return collectionFromRow(r);
    },
  );

  app.get(
    '/nft/collections/:addr/items',
    {
      schema: {
        tags: ['nft'],
        params: z.object({ addr: zCollection }),
        querystring: z.object({
          listed: zFlag,
          sort: z.enum(['price_asc', 'price_desc', 'rarity', 'id', 'recent']).default('id'),
          traits: z.string().max(4000).optional(),
          cursor: zCursor,
          limit: zLimit(50, 200),
        }),
        response: { 200: S.pageOf(S.NftItemSchema) },
      },
    },
    async (req) => {
      await exists(req.params.addr);
      const { sort, limit } = req.query;
      const traits: Record<string, string[]> = {};
      if (req.query.traits) {
        try {
          const v = JSON.parse(req.query.traits) as unknown;
          if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('shape');
          for (const [k, vals] of Object.entries(v as Record<string, unknown>)) {
            if (!Array.isArray(vals) || vals.length === 0 || vals.length > 50)
              throw new Error('shape');
            traits[cleanText(k, 64)] = vals.map((x) => cleanText(String(x), 64));
          }
          if (Object.keys(traits).length > 20) throw new Error('too many');
        } catch {
          throw badRequest('traits must be JSON like {"Background":["Red","Blue"]}');
        }
      }
      // price of the active listing (null when not listed)
      const price = sql`(select l.price from nft_listings l where l.collection = i.collection and l.nft_id = i.nft_id and l.active
        and (l.expires_at is null or l.expires_at > now()) order by l.id desc limit 1)`;
      const key = {
        price_asc: sql`-coalesce(${price}, ${BIG}::numeric)`,
        price_desc: sql`coalesce(${price}, -1)`,
        rarity: sql`-coalesce(i.rarity_rank, 2147483647)::numeric`,
        id: sql`-i.num::numeric`,
        recent: sql`i.num::numeric`,
      }[sort];
      // AND across trait types, OR across the values of one type (fragments folded one by one:
      // postgres.js treats an array inside sql`` as a value, not as a list of fragments)
      const traitFilters = Object.entries(traits).reduce(
        (acc, [t, vals]) => {
          const anyOf = vals
            .map(
              (v) =>
                sql`i.attributes @> ${JSON.stringify([{ trait_type: t, value: v }])}::text::jsonb`,
            )
            .reduce((a, f) => sql`${a} or ${f}`);
          return sql`${acc} and (${anyOf})`;
        },
        sql``,
      );
      const cur = decodeCursor<[string, number]>(req.query.cursor, ['s', 'n']);
      const tie = sort === 'recent' ? sql`x.num desc` : sql`x.num asc`;
      const list = await sql<Array<NftItemRow & { num: number; sort_key: string }>>`
        with base as (
          select i.collection, i.nft_id, i.num, ${key} as k
          from nft_items i
          where i.collection = ${req.params.addr}
            ${req.query.listed === '1' ? sql`and ${price} is not null` : sql``}
            ${traitFilters}
        ), page as (
          select * from base x
          ${cur ? sql`where (x.k < ${cur[0]}::numeric or (x.k = ${cur[0]}::numeric and x.num ${sort === 'recent' ? sql`<` : sql`>`} ${cur[1]}))` : sql``}
          order by x.k desc, ${tie} limit ${limit + 1}
        )
        select q.*, p.k::text as sort_key from (${nftItemSelect(sql)}) q
        join page p on p.collection = q.collection and p.nft_id = q.nft_id
        order by p.k desc, ${sort === 'recent' ? sql`p.num desc` : sql`p.num asc`}`;
      const more = list.length > limit;
      const slice = more ? list.slice(0, limit) : list;
      const last = slice[slice.length - 1];
      return {
        items: await itemsFromRows(sql, slice),
        next: more && last ? encodeCursor([last.sort_key, last.num]) : null,
      };
    },
  );

  app.get(
    '/nft/collections/:addr/traits',
    {
      schema: {
        tags: ['nft'],
        params: z.object({ addr: zCollection }),
        response: { 200: z.array(S.NftTraitSchema) },
      },
    },
    async (req) => {
      await exists(req.params.addr);
      const rows = await sql<
        Array<{ trait_type: string; value: string; count: number; floor: string | null }>
      >`
        with floors as (
          select a.trait_type, a.value, min(l.price) as floor
          from nft_listings l join nft_items i on i.collection = l.collection and i.nft_id = l.nft_id
          cross join lateral jsonb_to_recordset(i.attributes) as a(trait_type text, value text)
          where l.collection = ${req.params.addr} and l.active and (l.expires_at is null or l.expires_at > now())
          group by a.trait_type, a.value
        )
        select t.trait_type, t.value, t.count, f.floor::text as floor
        from nft_traits t left join floors f on f.trait_type = t.trait_type and f.value = t.value
        where t.collection = ${req.params.addr} order by t.trait_type, t.count desc, t.value`;
      const by = new Map<string, Array<{ value: string; count: number; floor: string | null }>>();
      for (const r of rows) {
        const list = by.get(r.trait_type) ?? [];
        list.push({
          value: cleanText(r.value, 64),
          count: r.count,
          floor: r.floor === null ? null : normAmount(r.floor),
        });
        by.set(r.trait_type, list);
      }
      return [...by].map(([trait_type, values]) => ({
        trait_type: cleanText(trait_type, 64),
        values,
      }));
    },
  );

  app.get(
    '/nft/collections/:addr/activity',
    {
      schema: {
        tags: ['nft'],
        params: z.object({ addr: zCollection }),
        querystring: z.object({
          cursor: zCursor,
          limit: zLimit(50, 200),
          kind: z.enum(['mint', 'list', 'cancel', 'sale', 'offer', 'transfer']).optional(),
          /** one item's history (P15 item page) */
          nft: z
            .string()
            .regex(/^[1-9]\d{0,19}$/)
            .optional(),
        }),
        response: { 200: S.pageOf(S.NftActivitySchema) },
      },
    },
    async (req) => {
      const c = decodeCursor<[number, number, number, string]>(req.query.cursor, [
        'n',
        'n',
        'n',
        's',
      ]);
      const rows = await sql<
        Array<NftActivityRow & { height: number; tx_index: number; event_index: number }>
      >`
        select * from nft_activity a where a.collection = ${req.params.addr}
          ${req.query.kind ? sql`and a.kind = ${req.query.kind}` : sql``}
          ${req.query.nft ? sql`and a.nft_id = ${req.query.nft}` : sql``}
          ${c ? sql`and (a.height, a.tx_index, a.event_index, a.id) < (${c[0]}, ${c[1]}, ${c[2]}, ${c[3]})` : sql``}
        order by a.height desc, a.tx_index desc, a.event_index desc, a.id desc limit ${req.query.limit + 1}`;
      return toPage(rows, req.query.limit, nftActivityFromRow, (r) => [
        r.height,
        r.tx_index,
        r.event_index,
        r.id,
      ]);
    },
  );

  app.get(
    '/nft/collections/:addr/offers',
    {
      schema: {
        tags: ['nft'],
        params: z.object({ addr: zCollection }),
        response: { 200: z.array(S.OfferSchema) },
      },
    },
    async (req) => {
      await exists(req.params.addr);
      const rows = await sql<OfferRow[]>`
        select id, kind, collection, nft_id, bidder, price_per_item::text, quantity, remaining, expires_at from nft_offers
        where collection = ${req.params.addr} and active and remaining > 0 and (expires_at is null or expires_at > now())
        order by price_per_item desc, id limit 200`;
      return rows.map(offerFromRow);
    },
  );

  app.get(
    '/nft/items/:addr/:id',
    {
      schema: {
        tags: ['nft'],
        params: z.object({
          addr: zCollection,
          id: z.string().regex(/^[1-9]\d{0,9}$/, 'decimal NFT id'),
        }),
        response: { 200: S.NftItemSchema },
      },
    },
    async (req) => {
      const rows = await sql<
        NftItemRow[]
      >`${nftItemSelect(sql)} where i.collection = ${req.params.addr} and i.nft_id = ${req.params.id}`;
      if (rows.length === 0) throw notFound('item not found');
      return (await itemsFromRows(sql, rows))[0] as T.NftItem;
    },
  );

  app.get(
    '/nft/collections/:addr/holders',
    {
      schema: {
        tags: ['nft'],
        params: z.object({ addr: zCollection }),
        querystring: z.object({ limit: zLimit(20, 100) }),
        response: { 200: z.array(S.NftHolderSchema) },
      },
    },
    async (req) => {
      const [c] = await sql<
        Array<{ minted: number }>
      >`select minted from nft_collections where address = ${req.params.addr}`;
      if (!c) throw notFound('collection not found');
      // escrowed NFTs keep the seller as `owner` (P06), so listed items count for their holder
      const rows = await sql<Array<{ owner: string; name: string | null; n: number }>>`
        select owner, primary_name(owner) as name, count(*)::int as n from nft_items
        where collection = ${req.params.addr} group by owner
        order by n desc, owner limit ${req.query.limit}`;
      return rows.map((r) => ({
        address: r.owner,
        name: r.name,
        count: r.n,
        pct: pct(BigInt(r.n), BigInt(Math.max(1, c.minted))),
      }));
    },
  );

  app.get(
    '/nft/collections/:addr/history',
    {
      schema: {
        tags: ['nft'],
        params: z.object({ addr: zCollection }),
        querystring: z.object({ tf: z.enum(['1h', '1d']).default('1h') }),
        response: { 200: z.array(S.NftHistoryPointSchema) },
      },
    },
    async (req) => {
      await exists(req.params.addr);
      const { step, points } = HISTORY[req.query.tf];
      const now = Date.now();
      const last = Math.floor(now / step) * step;
      const starts = Array.from({ length: points }, (_, i) => last - (points - 1 - i) * step);
      // floor at the end of each bucket (now for the current one): listings created before it,
      // not closed before it and not expired at it; closing times come from the block table
      const rows = await sql<
        Array<{ t: number; floor: string | null; volume: string; sales: number }>
      >`
        with b as (
          select x.t, to_timestamp(x.t / 1000.0) as t0,
            least(to_timestamp((x.t + ${step}) / 1000.0), now()) as t1
          from unnest(${starts}::float8[]) as x(t)
        )
        select b.t::float8 as t,
          (select min(l.price)::text from nft_listings l
             left join blocks cb on cb.height = l.closed_height
             where l.collection = ${req.params.addr} and l.created_at <= b.t1
               and (l.closed_height is null or cb.time > b.t1)
               and (l.expires_at is null or l.expires_at > b.t1)) as floor,
          (select coalesce(sum(s.price), 0)::text from nft_sales s
             where s.collection = ${req.params.addr} and s.ts >= b.t0 and s.ts < b.t1) as volume,
          (select count(*) from nft_sales s
             where s.collection = ${req.params.addr} and s.ts >= b.t0 and s.ts < b.t1)::int as sales
        from b order by b.t`;
      return rows.map((r) => ({
        t: Number(r.t),
        floor: r.floor === null ? null : normAmount(r.floor),
        volume: normAmount(r.volume),
        sales: r.sales,
      }));
    },
  );

  app.get(
    '/nft/allowlists/:root',
    {
      schema: {
        tags: ['nft'],
        params: z.object({ root: z.string().regex(/^[0-9a-fA-F]{64}$/, '32-byte hex root') }),
        response: { 200: S.NftAllowlistSchema },
      },
    },
    async (req) => {
      const root = req.params.root.toLowerCase();
      const [r] = await sql<
        Array<{ addresses: string[] }>
      >`select addresses from nft_allowlists where root = ${root}`;
      if (!r) throw notFound('allowlist not published');
      return { root, uri: `${d.env.nftUriBase}/allowlists/${root}.json`, addresses: r.addresses };
    },
  );

  app.put(
    '/nft/collections/:addr/profile',
    {
      schema: {
        tags: ['nft'],
        security: [{ session: [] }],
        params: z.object({ addr: zCollection }),
        body: z.object({ banner: z.string().max(512).nullable() }),
        response: { 200: z.object({ banner: z.string().nullable() }) },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      const [c] = await sql<
        Array<{ creator: string }>
      >`select creator from nft_collections where address = ${req.params.addr}`;
      if (!c) throw notFound('collection not found');
      if (c.creator !== s.addr) throw forbidden('only the creator can edit the collection');
      const banner = req.body.banner;
      const sha = mediaShaOf(banner, d.env.mediaBaseUrl);
      if (banner !== null && !sha)
        throw badRequest('banner must be an uploaded image (POST /media)');
      await sql`
        insert into nft_collection_profiles (address, banner, updated_at)
        values (${req.params.addr}, ${banner}, now())
        on conflict (address) do update set banner = excluded.banner, updated_at = now()`;
      if (sha)
        await sql`update media set referenced_at = coalesce(referenced_at, now()) where sha256 = ${sha}`;
      return { banner };
    },
  );

  app.get(
    '/nft/drops',
    {
      schema: {
        tags: ['nft'],
        querystring: z.object({ state: z.enum(['live', 'upcoming', 'ended']) }),
        response: { 200: z.array(S.NftCollectionSchema) },
      },
    },
    async (req) => {
      const rows = await sql<CollectionRow[]>`${collectionSelect(sql)}
        where not exists (select 1 from hidden h where h.kind = 'collection' and h.id = c.address)
        order by c.created_height desc limit 500`;
      const now = Date.now();
      const out = rows.filter((r) => {
        const live = activePhaseIndex(r.phases, now) !== null && r.minted < r.max_supply;
        const upcoming =
          !live && r.minted < r.max_supply && r.phases.some((p) => p.start_time > now);
        return req.query.state === 'live'
          ? live
          : req.query.state === 'upcoming'
            ? upcoming
            : !live && !upcoming;
      });
      const start = (r: CollectionRow) =>
        r.phases.find((p) => p.start_time > now)?.start_time ?? Number.MAX_SAFE_INTEGER;
      if (req.query.state === 'upcoming') out.sort((a, b) => start(a) - start(b));
      return out.map((r) => collectionFromRow(r, now));
    },
  );
}
