/** Wallet views: portfolio with PnL, activity, trades, created tokens, NFTs (02 §3). */
import { z } from 'zod';
import { DENOM } from '@degen/config';
import { cleanText } from '@degen/sdk/core';
import type * as T from '@degen/types';
import {
  activityFromRow,
  addDec,
  avgCost,
  cmpDec,
  decodeCursor,
  encodeCursor,
  itemsFromRows,
  nftActivityFromRow,
  nftItemSelect,
  normAmount,
  normDec,
  offerFromRow,
  quoteDec,
  toPage,
  tokenSelect,
  tokenWithStatsFromRow,
  tradeFromRow,
  tradeSelect,
  valueQuoteBase,
  type ActivityRow,
  type NftActivityRow,
  type NftItemRow,
  type OfferRow,
  type TokenRow,
  type TradeRow,
} from '@degen/service-shared';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { zAccount, zCollection, zCursor, zFlag, zLimit } from '../guards.ts';

const ACTIVITY_KINDS: ReadonlySet<string> = new Set(S.ActivityKindSchema.options);

export async function walletRoutes(app: App, d: Deps): Promise<void> {
  const { sql } = d;

  app.get(
    '/wallets/:addr/portfolio',
    {
      schema: {
        tags: ['wallets'],
        params: z.object({ addr: zAccount }),
        response: { 200: S.PortfolioSchema },
      },
    },
    async (req) => {
      const addr = req.params.addr;
      const [meta] = await sql<Array<{ name: string | null; native: string | null }>>`
        select primary_name(${addr}) as name,
          (select amount::text from balances where address = ${addr} and denom = ${DENOM.base}) as native`;
      const rows = await sql<
        Array<{
          ta: string;
          symbol: string;
          image: string | null;
          decimals: number;
          balance: string;
          cost: string;
          realized: string;
          bought: string;
          sold: string;
          buys: number;
          sells: number;
          transfer_in: boolean;
          first_at: Date | null;
          last_at: Date | null;
          created_at: Date;
          price: string | null;
        }>
      >`
        select p.ta, t.symbol, t.image, t.decimals, coalesce(b.amount, 0)::text as balance,
          p.cost_basis_quote::text as cost, p.realized_pnl_quote::text as realized, p.bought_quote::text as bought,
          p.sold_quote::text as sold, p.buys, p.sells, p.transfer_in, p.first_at, p.last_at, t.created_at,
          coalesce(s.price, t.last_price)::text as price
        from positions p join tokens t on t.ta = p.ta
        left join balances b on b.address = p.address and b.denom = t.denom
        left join token_stats s on s.ta = p.ta
        where p.address = ${addr} and (coalesce(b.amount, 0) > 0 or p.buys + p.sells > 0)`;
      const positions: T.Position[] = rows.map((r) => {
        const balance = BigInt(r.balance);
        const cost = BigInt(r.cost);
        const value = r.price ? valueQuoteBase(r.price, balance, r.decimals) : 0n;
        return {
          ta: r.ta,
          symbol: cleanText(r.symbol, 10),
          image: r.image,
          decimals: r.decimals,
          balance: balance.toString(),
          avgCostQuote: avgCost(
            {
              balance,
              cost,
              realized: 0n,
              bought: 0n,
              sold: 0n,
              buys: r.buys,
              sells: r.sells,
              transferIn: r.transfer_in,
            },
            r.decimals,
          ),
          costBasisQuote: quoteDec(cost),
          valueQuote: quoteDec(value),
          realizedPnlQuote: quoteDec(BigInt(r.realized)),
          unrealizedPnlQuote: quoteDec(value - cost),
          boughtQuote: quoteDec(BigInt(r.bought)),
          soldQuote: quoteDec(BigInt(r.sold)),
          firstTradeAt: (r.first_at ?? r.created_at).getTime(),
          lastTradeAt: (r.last_at ?? r.created_at).getTime(),
        };
      });
      positions.sort((a, b) => cmpDec(b.valueQuote, a.valueQuote) || a.ta.localeCompare(b.ta));
      const sum = (f: (p: T.Position) => string) =>
        normDec(positions.reduce((acc, p) => addDec(acc, f(p)), '0'));
      return {
        address: addr,
        name: meta?.name ?? null,
        native: normAmount(meta?.native ?? '0'),
        positions,
        totals: {
          valueQuote: sum((p) => p.valueQuote),
          realizedPnlQuote: sum((p) => p.realizedPnlQuote),
          unrealizedPnlQuote: sum((p) => p.unrealizedPnlQuote),
        },
      };
    },
  );

  app.get(
    '/wallets/:addr/activity',
    {
      schema: {
        tags: ['wallets'],
        params: z.object({ addr: zAccount }),
        querystring: z.object({
          cursor: zCursor,
          limit: zLimit(50, 200),
          // One kind or a comma-separated list (`bridge_in,bridge_out`, P14).
          kind: z
            .string()
            .max(200)
            .refine(
              (v) => v.split(',').every((k) => ACTIVITY_KINDS.has(k)),
              'unknown activity kind',
            )
            .optional(),
        }),
        response: { 200: S.pageOf(S.ActivitySchema) },
      },
    },
    async (req) => {
      const c = decodeCursor<[number, number, number]>(req.query.cursor, ['n', 'n', 'n']);
      const kinds = req.query.kind ? [...new Set(req.query.kind.split(','))] : null;
      const n = sql`split_part(a.id, ':', 3)::int`;
      const rows = await sql<Array<ActivityRow & { tx_index: number }>>`
        select a.* from activity a where a.address = ${req.params.addr}
          ${kinds ? sql`and a.kind in ${sql(kinds)}` : sql``}
          ${c ? sql`and (a.height, a.tx_index, ${n}) < (${c[0]}, ${c[1]}, ${c[2]})` : sql``}
        order by a.height desc, a.tx_index desc, ${n} desc limit ${req.query.limit + 1}`;
      return toPage(rows, req.query.limit, activityFromRow, (r) => [
        r.height,
        r.tx_index,
        Number(r.id.split(':')[2] ?? 0),
      ]);
    },
  );

  app.get(
    '/wallets/:addr/trades',
    {
      schema: {
        tags: ['wallets'],
        params: z.object({ addr: zAccount }),
        querystring: z.object({
          cursor: zCursor,
          limit: zLimit(50, 200),
          ta: z.string().optional(),
        }),
        response: { 200: S.pageOf(S.TradeSchema) },
      },
    },
    async (req) => {
      const c = decodeCursor<[number, number, number]>(req.query.cursor, ['n', 'n', 'n']);
      const rows = await sql<TradeRow[]>`${tradeSelect(sql)}
        where tr.trader = ${req.params.addr}
          ${req.query.ta ? sql`and tr.ta = ${req.query.ta}` : sql``}
          ${c ? sql`and (tr.height, tr.tx_index, tr.event_index) < (${c[0]}, ${c[1]}, ${c[2]})` : sql``}
        order by tr.height desc, tr.tx_index desc, tr.event_index desc limit ${req.query.limit + 1}`;
      return toPage(rows, req.query.limit, tradeFromRow, (r) => [
        r.height,
        r.tx_index,
        r.event_index,
      ]);
    },
  );

  app.get(
    '/wallets/:addr/meta',
    {
      schema: {
        tags: ['wallets'],
        params: z.object({ addr: zAccount }),
        response: {
          200: z.object({
            firstSeen: z.number().nullable(),
            firstFunder: z.string().nullable(),
            txCount: z.number().int(),
          }),
        },
      },
    },
    async (req) => {
      // Public on-chain facts only (Scan "Funded by"); X data and volume stay internal (02 §12.1).
      const [r] = await sql<
        Array<{ first_seen_at: Date | null; first_funder: string | null; tx_count: number | null }>
      >`select first_seen_at, first_funder, tx_count from address_meta where address = ${req.params.addr}`;
      return {
        firstSeen: r?.first_seen_at ? r.first_seen_at.getTime() : null,
        firstFunder: r?.first_funder ?? null,
        txCount: r?.tx_count ?? 0,
      };
    },
  );

  app.get(
    '/wallets/:addr/created',
    {
      schema: {
        tags: ['wallets'],
        params: z.object({ addr: zAccount }),
        response: { 200: z.array(S.TokenWithStatsSchema) },
      },
    },
    async (req) => {
      const rows = await sql<TokenRow[]>`${tokenSelect(sql)} where t.creator = ${req.params.addr}
        order by t.created_height desc limit 200`;
      return rows.map(tokenWithStatsFromRow);
    },
  );

  app.get(
    '/wallets/:addr/nfts',
    {
      schema: {
        tags: ['wallets'],
        params: z.object({ addr: zAccount }),
        querystring: z.object({
          cursor: zCursor,
          limit: zLimit(50, 200),
          collection: zCollection.optional(),
          listed: zFlag,
        }),
        response: { 200: S.pageOf(S.NftItemSchema) },
      },
    },
    async (req) => {
      const c = decodeCursor<[string, number]>(req.query.cursor, ['s', 'n']);
      const rows = await sql<Array<NftItemRow & { num: number }>>`${nftItemSelect(sql)}
        where i.owner = ${req.params.addr}
          ${req.query.collection ? sql`and i.collection = ${req.query.collection}` : sql``}
          ${
            req.query.listed === '1'
              ? sql`and exists (select 1 from nft_listings l where l.collection = i.collection and l.nft_id = i.nft_id
                  and l.active and l.seller = ${req.params.addr} and (l.expires_at is null or l.expires_at > now()))`
              : sql``
          }
          ${c ? sql`and (i.collection, i.num) > (${c[0]}, ${c[1]})` : sql``}
        order by i.collection, i.num limit ${req.query.limit + 1}`;
      const more = rows.length > req.query.limit;
      const slice = more ? rows.slice(0, req.query.limit) : rows;
      const items = await itemsFromRows(sql, slice);
      const last = slice[slice.length - 1];
      return { items, next: more && last ? encodeCursor([last.collection, last.num]) : null };
    },
  );

  app.get(
    '/wallets/:addr/nft-offers',
    {
      schema: {
        tags: ['wallets'],
        params: z.object({ addr: zAccount }),
        querystring: z.object({ side: z.enum(['made', 'received']).default('made') }),
        response: { 200: z.array(S.OfferSchema) },
      },
    },
    async (req) => {
      const a = req.params.addr;
      const live = sql`o.active and o.remaining > 0 and (o.expires_at is null or o.expires_at > now())`;
      const rows =
        req.query.side === 'made'
          ? await sql<OfferRow[]>`
              select o.id, o.kind, o.collection, o.nft_id, o.bidder, o.price_per_item::text, o.quantity, o.remaining, o.expires_at
              from nft_offers o where o.bidder = ${a} and ${live}
              order by o.price_per_item desc, o.id limit 200`
          : await sql<OfferRow[]>`
              select o.id, o.kind, o.collection, o.nft_id, o.bidder, o.price_per_item::text, o.quantity, o.remaining, o.expires_at
              from nft_offers o where ${live} and o.bidder <> ${a} and (
                (o.kind = 'item' and exists (select 1 from nft_items i
                   where i.collection = o.collection and i.nft_id = o.nft_id and i.owner = ${a}))
                or (o.kind = 'collection' and exists (select 1 from nft_items i
                   where i.collection = o.collection and i.owner = ${a})))
              order by o.price_per_item desc, o.id limit 200`;
      return rows.map(offerFromRow);
    },
  );

  app.get(
    '/wallets/:addr/nft-activity',
    {
      schema: {
        tags: ['wallets'],
        params: z.object({ addr: zAccount }),
        querystring: z.object({ cursor: zCursor, limit: zLimit(50, 200) }),
        response: { 200: S.pageOf(S.NftActivitySchema) },
      },
    },
    async (req) => {
      const a = req.params.addr;
      const c = decodeCursor<[number, number, number, string]>(req.query.cursor, [
        'n',
        'n',
        'n',
        's',
      ]);
      const rows = await sql<
        Array<NftActivityRow & { height: number; tx_index: number; event_index: number }>
      >`
        select * from nft_activity a where (a.from_addr = ${a} or a.to_addr = ${a})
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
}
