/** Tokens, trades, candles, holders, top traders, token profiles, pulse, trending, pools (02 §3). */
import { z } from 'zod';
import { cleanText } from '@degen/sdk/core';
import type * as T from '@degen/types';
import {
  DEFAULT_PULSE,
  KEYS,
  MODULE_ADDRESS,
  SHORT_CANDLES_TTL_MS,
  TF_MS,
  candleAccDto,
  candleFromRow,
  decodeCursor,
  fetchToken,
  fetchTokens,
  isModuleAddress,
  normAmount,
  pct,
  poolFromRow,
  poolSelect,
  quoteDec,
  toPage,
  tokenSelect,
  tokenWithStatsFromRow,
  tradeFromRow,
  tradeSelect,
  type CandleAcc,
  type CandleRow,
  type PoolRow,
  type PulseThresholds,
  type TokenRow,
  type TradeRow,
} from '@degen/service-shared';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { badRequest, forbidden, notFound } from '../errors.ts';
import { isModerator, requireSession, zCursor, zFlag, zLimit, zTa } from '../guards.ts';
import { mediaShaOf } from '../media.ts';

const MAX_CANDLES = 1500;
const dec = z.string().regex(/^\d+(\.\d{1,18})?$/, 'decimal string');
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const MODULE_TAG: Record<string, T.Holder['tags'][number]> = {
  [MODULE_ADDRESS.launchpad]: 'curve',
  [MODULE_ADDRESS.amm]: 'pool',
  [MODULE_ADDRESS.burn]: 'burn',
};

/** Candles of a subject (TA or `pool:{id}`): ≥ 1m from Postgres, 1s/15s from Redis (last 30 min). */
export async function candlesOf(
  d: Deps,
  subject: string,
  tf: T.Timeframe,
  from?: number,
  to?: number,
): Promise<T.Candle[]> {
  const now = Date.now();
  const end = to ?? now;
  if (tf === '1s' || tf === '15s') {
    const start = Math.max(from ?? 0, now - SHORT_CANDLES_TTL_MS);
    const raw = await d.redis.zrangebyscore(KEYS.candles(subject, tf), start, end);
    return raw.slice(-MAX_CANDLES).map((r) => candleAccDto(JSON.parse(r) as CandleAcc));
  }
  const start = from ?? end - TF_MS[tf] * MAX_CANDLES;
  const rows = await d.sql<CandleRow[]>`
    select t, o::text, h::text, l::text, c::text, v::text, n from candles
    where subject = ${subject} and tf = ${tf} and t >= ${new Date(start)} and t <= ${new Date(end)}
    order by t desc limit ${MAX_CANDLES}`;
  return rows.reverse().map(candleFromRow);
}

export async function tokenRoutes(app: App, d: Deps): Promise<void> {
  const { sql } = d;
  const token = async (ta: string) => {
    const t = await fetchToken(sql, ta);
    if (!t) throw notFound('token not found');
    return t;
  };

  // ---------------------------------------------------------------- lists
  const SORTS = [
    'trending',
    'new',
    'mcap',
    'volume24h',
    'change5m',
    'change1h',
    'change6h',
    'change24h',
  ] as const;
  app.get(
    '/tokens',
    {
      schema: {
        tags: ['tokens'],
        querystring: z.object({
          sort: z.enum(SORTS).default('trending'),
          // trending window of sort=trending (P12); boosts never enter trending_scores
          window: S.WindowSchema.default('h1'),
          order: z.enum(['desc', 'asc']).default('desc'),
          status: z.enum(['curve', 'graduated', 'all']).default('all'),
          cursor: zCursor,
          limit: zLimit(50, 200),
          includeHidden: zFlag,
        }),
        response: { 200: S.pageOf(S.TokenWithStatsSchema) },
      },
    },
    async (req) => {
      const { sort, status, limit, window, order } = req.query;
      const withHidden = req.query.includeHidden === '1' && (await isModerator(d, req));
      const key = {
        trending: sql`coalesce(tsc.score, -1000000)::numeric`,
        new: sql`t.created_height::numeric`,
        mcap: sql`coalesce(s.mcap, 0)`,
        volume24h: sql`coalesce(s.volume_h24, 0)`,
        change5m: sql`coalesce((s.data->'change'->>'m5')::numeric, 0)`,
        change1h: sql`coalesce(s.change_h1, 0)`,
        change6h: sql`coalesce((s.data->'change'->>'h6')::numeric, 0)`,
        change24h: sql`coalesce(s.change_h24, 0)`,
      }[sort];
      const asc = order === 'asc';
      const c = decodeCursor<[string, string]>(req.query.cursor, ['s', 's']);
      const after = c
        ? asc
          ? sql`and (${key}, t.ta) > (${c[0]}::numeric, ${c[1]})`
          : sql`and (${key}, t.ta) < (${c[0]}::numeric, ${c[1]})`
        : sql``;
      const rows = await sql<Array<TokenRow & { sort_key: string }>>`
        ${tokenSelect(sql, sql`, (${key})::text as sort_key`)}
        left join trending_scores tsc on tsc.ta = t.ta and tsc.win = ${window}
        where true
          ${status === 'all' ? sql`` : sql`and t.status = ${status}`}
          ${withHidden ? sql`` : sql`and not exists (select 1 from hidden h where h.kind = 'token' and h.id = t.ta)`}
          ${after}
        order by ${key} ${asc ? sql`asc` : sql`desc`}, t.ta ${asc ? sql`asc` : sql`desc`}
        limit ${limit + 1}`;
      return toPage(rows, limit, tokenWithStatsFromRow, (r) => [r.sort_key, r.ta]);
    },
  );

  app.get(
    '/tokens/:ta',
    {
      schema: {
        tags: ['tokens'],
        params: z.object({ ta: zTa }),
        response: { 200: S.TokenWithStatsSchema },
      },
    },
    async (req) => token(req.params.ta),
  );

  // ---------------------------------------------------------------- trades, candles
  app.get(
    '/tokens/:ta/trades',
    {
      schema: {
        tags: ['tokens'],
        params: z.object({ ta: zTa }),
        querystring: z.object({
          cursor: zCursor,
          limit: zLimit(50, 200),
          trader: z.string().optional(),
          minQuote: z
            .string()
            .regex(/^\d{1,40}$/, 'integer udegen')
            .optional(),
          side: z.enum(['buy', 'sell']).optional(),
        }),
        response: { 200: S.pageOf(S.TradeSchema) },
      },
    },
    async (req) => {
      const { trader, minQuote, side, limit } = req.query;
      const c = decodeCursor<[number, number, number]>(req.query.cursor, ['n', 'n', 'n']);
      const rows = await sql<TradeRow[]>`${tradeSelect(sql)}
        where tr.ta = ${req.params.ta}
          ${trader ? sql`and tr.trader = ${trader}` : sql``}
          ${minQuote ? sql`and tr.quote_amount >= ${minQuote}::numeric` : sql``}
          ${side ? sql`and tr.side = ${side}` : sql``}
          ${c ? sql`and (tr.height, tr.tx_index, tr.event_index) < (${c[0]}, ${c[1]}, ${c[2]})` : sql``}
        order by tr.height desc, tr.tx_index desc, tr.event_index desc limit ${limit + 1}`;
      return toPage(rows, limit, tradeFromRow, (r) => [r.height, r.tx_index, r.event_index]);
    },
  );

  app.get(
    '/tokens/:ta/candles',
    {
      schema: {
        tags: ['tokens'],
        params: z.object({ ta: zTa }),
        querystring: z.object({
          tf: S.TimeframeSchema,
          from: z.coerce.number().int().min(0).optional(),
          to: z.coerce.number().int().min(0).optional(),
        }),
        response: { 200: z.array(S.CandleSchema) },
      },
    },
    async (req) => candlesOf(d, req.params.ta, req.query.tf, req.query.from, req.query.to),
  );

  // ---------------------------------------------------------------- holders, top traders, pools
  app.get(
    '/tokens/:ta/holders',
    {
      schema: {
        tags: ['tokens'],
        params: z.object({ ta: zTa }),
        querystring: z.object({ limit: zLimit(100, 200) }),
        response: { 200: z.array(S.HolderSchema) },
      },
    },
    async (req) => {
      const t = await token(req.params.ta);
      const [burn] = await sql<Array<{ amount: string }>>`
        select amount::text from balances where address = ${MODULE_ADDRESS.burn} and denom = ${t.denom}`;
      const supply = BigInt(t.totalSupply);
      const circ = supply - BigInt(burn?.amount ?? '0');
      const rows = await sql<
        Array<{
          address: string;
          amount: string;
          name: string | null;
          first_funder: string | null;
          sniper: boolean;
        }>
      >`
        select b.address, b.amount::text, primary_name(b.address) as name, m.first_funder,
          exists (select 1 from trades tr where tr.ta = ${t.ta} and tr.trader = b.address and 'sniper' = any(tr.tags)) as sniper
        from balances b left join address_meta m on m.address = b.address
        where b.denom = ${t.denom} and b.amount > 0
        order by b.amount desc, b.address limit ${req.query.limit}`;
      const [bundlers] = await sql<
        Array<{ bundlers: string[] }>
      >`select bundlers from tokens where ta = ${t.ta}`;
      const bset = new Set(bundlers?.bundlers ?? []);
      return rows.map((r): T.Holder => {
        const tags: T.Holder['tags'] = [];
        if (r.address === t.creator) tags.push('creator');
        const mod = MODULE_TAG[r.address];
        if (mod) tags.push(mod);
        else if (isModuleAddress(r.address)) tags.push('module');
        if (r.sniper) tags.push('sniper');
        if (bset.has(r.address)) tags.push('bundler');
        if (t.creator && r.first_funder === t.creator && r.address !== t.creator)
          tags.push('insider');
        return {
          address: r.address,
          name: r.name,
          balance: normAmount(r.amount),
          pct: pct(BigInt(r.amount), circ > 0n ? circ : supply),
          tags,
        };
      });
    },
  );

  app.get(
    '/tokens/:ta/top-traders',
    {
      schema: {
        tags: ['tokens'],
        params: z.object({ ta: zTa }),
        querystring: z.object({ limit: zLimit(50, 200) }),
        response: { 200: z.array(S.TopTraderSchema) },
      },
    },
    async (req) => {
      const t = await token(req.params.ta);
      const price = t.stats.priceQuote;
      // pnl (udegen) = realized + value − cost basis; value = balance × price × 10^6 / 10^decimals
      const rows = await sql<
        Array<{
          address: string;
          name: string | null;
          bought: string;
          sold: string;
          pnl: string;
          balance: string;
          trades: number;
        }>
      >`
        select p.address, primary_name(p.address) as name, p.bought_quote::text as bought, p.sold_quote::text as sold,
          trunc(p.realized_pnl_quote + p.balance * ${price}::numeric * 1000000 / power(10::numeric, ${t.decimals}) - p.cost_basis_quote)::text as pnl,
          p.balance::text, (p.buys + p.sells)::int as trades
        from positions p where p.ta = ${t.ta} and (p.buys + p.sells) > 0
        order by trunc(p.realized_pnl_quote + p.balance * ${price}::numeric * 1000000 / power(10::numeric, ${t.decimals}) - p.cost_basis_quote) desc, p.address
        limit ${req.query.limit}`;
      return rows.map((r) => ({
        address: r.address,
        name: r.name,
        boughtQuote: quoteDec(BigInt(r.bought)),
        soldQuote: quoteDec(BigInt(r.sold)),
        pnlQuote: quoteDec(BigInt(r.pnl)),
        balance: normAmount(r.balance),
        trades: r.trades,
      }));
    },
  );

  app.get(
    '/tokens/:ta/pools',
    {
      schema: {
        tags: ['tokens'],
        params: z.object({ ta: zTa }),
        response: { 200: z.array(S.PoolSchema) },
      },
    },
    async (req) => {
      const denom = `t/${req.params.ta}`;
      const rows = await sql<
        PoolRow[]
      >`${poolSelect(sql)} where p.denom0 = ${denom} or p.denom1 = ${denom}
        order by coalesce(ps.tvl, 0) desc, p.id`;
      return rows.map(poolFromRow);
    },
  );

  // ---------------------------------------------------------------- token profiles
  // boostScore: Σ boost payments in DEGEN, each decaying linearly to 0 over decayHours (TUNE)
  const boostWeight = sql`sum(amount * greatest(0, 1 - extract(epoch from (now() - ts)) / (coalesce((select (value->>'decayHours')::numeric from config where key = 'boost'), 24) * 3600)))`;
  const boostScoreOf = (score: string | null | undefined): number =>
    score ? Math.floor(Number(quoteDec(BigInt(score.split('.')[0] ?? '0'))) * 100) / 100 : 0;
  const profileOf = async (ta: string): Promise<T.TokenProfile | null> => {
    const [p] = await sql<
      Array<{ ta: string; banner: string | null; links: T.TokenProfile['links']; updated_at: Date }>
    >`
      select ta, banner, links, updated_at from token_profiles where ta = ${ta}`;
    const [b] = await sql<Array<{ score: string | null }>>`
      select (${boostWeight})::text as score
      from token_boosts where ta = ${ta} and ts > now() - interval '30 days'`;
    const boostScore = boostScoreOf(b?.score);
    if (!p)
      return boostScore > 0 ? { ta, banner: null, links: [], updatedAt: 0, boostScore } : null;
    return {
      ta: p.ta,
      banner: p.banner,
      links: (p.links ?? []).map((l) => ({ label: cleanText(l.label, 32), url: l.url })),
      updatedAt: p.updated_at.getTime(),
      boostScore,
    };
  };
  app.get(
    '/tokens/:ta/profile',
    {
      schema: {
        tags: ['tokens'],
        params: z.object({ ta: zTa }),
        response: { 200: S.TokenProfileSchema.nullable() },
      },
    },
    async (req) => profileOf(req.params.ta),
  );
  app.put(
    '/tokens/:ta/profile',
    {
      schema: {
        tags: ['tokens'],
        security: [{ session: [] }],
        params: z.object({ ta: zTa }),
        body: z.object({
          banner: z.string().max(512).nullable(),
          links: z
            .array(
              z.object({
                label: z.string().max(64),
                url: z
                  .string()
                  .max(256)
                  .regex(/^https:\/\/[\x21-\x7e]+$/, 'https URL'),
              }),
            )
            .max(8),
        }),
        response: { 200: S.TokenProfileSchema },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      const [t] = await sql<Array<{ creator: string | null; metadata_admin: string | null }>>`
        select creator, metadata_admin from tokens where ta = ${req.params.ta}`;
      if (!t) throw notFound('token not found');
      if (s.addr !== t.creator && s.addr !== t.metadata_admin)
        throw forbidden('only the creator or the metadata admin can edit the token profile');
      const banner = req.body.banner;
      const sha = mediaShaOf(banner, d.env.mediaBaseUrl);
      if (banner !== null && !sha)
        throw badRequest('banner must be an uploaded image (POST /media)');
      const links = req.body.links.map((l) => ({
        label: cleanText(l.label, 32) || 'Link',
        url: l.url,
      }));
      await sql`
        insert into token_profiles (ta, banner, links, updated_at, updated_by)
        values (${req.params.ta}, ${banner}, ${JSON.stringify(links)}::text::jsonb, now(), ${s.addr})
        on conflict (ta) do update set banner = excluded.banner, links = excluded.links, updated_at = now(), updated_by = excluded.updated_by`;
      if (sha)
        await sql`update media set referenced_at = coalesce(referenced_at, now()) where sha256 = ${sha}`;
      return (await profileOf(req.params.ta)) as T.TokenProfile;
    },
  );

  // ---------------------------------------------------------------- pulse, trending
  app.get(
    '/pulse',
    {
      schema: {
        tags: ['tokens'],
        querystring: z.object({
          col: z.enum(['new', 'stretch', 'migrated']),
          minMcap: dec.optional(),
          maxMcap: dec.optional(),
          minHolders: z.coerce.number().int().min(0).optional(),
          maxCreatorPct: dec.optional(),
          hasSocials: zFlag,
          q: z.string().max(64).optional(),
        }),
        response: { 200: z.array(S.TokenWithStatsSchema) },
      },
    },
    async (req) => {
      const qy = req.query;
      const [cfg] = await sql<
        Array<{ value: Partial<PulseThresholds> }>
      >`select value from config where key = 'pulse'`;
      const th: PulseThresholds = { ...DEFAULT_PULSE, ...(cfg?.value ?? {}) };
      const now = Date.now();
      const col =
        qy.col === 'new'
          ? sql`not c.complete and t.created_at > ${new Date(now - th.newMaxAgeMin * 60_000)} and c.progress_bps < ${th.newMaxProgressBps}`
          : qy.col === 'stretch'
            ? sql`not c.complete and c.progress_bps >= ${th.stretchMinProgressBps}`
            : sql`c.complete and c.graduated_at > ${new Date(now - th.migratedMaxAgeHours * 3_600_000)}`;
      const order =
        qy.col === 'new'
          ? sql`t.created_height desc`
          : qy.col === 'stretch'
            ? sql`c.progress_bps desc, t.created_height desc`
            : sql`c.graduated_at desc`;
      const q = qy.q ? cleanText(qy.q, 64).toLowerCase() : '';
      const rows = await sql<TokenRow[]>`${tokenSelect(sql)}
        where c.ta is not null and ${col}
          and not exists (select 1 from hidden h where h.kind = 'token' and h.id = t.ta)
          ${qy.minMcap ? sql`and coalesce(s.mcap, 0) >= ${qy.minMcap}::numeric` : sql``}
          ${qy.maxMcap ? sql`and coalesce(s.mcap, 0) <= ${qy.maxMcap}::numeric` : sql``}
          ${qy.minHolders !== undefined ? sql`and coalesce(s.holders, 0) >= ${qy.minHolders}` : sql``}
          ${qy.maxCreatorPct ? sql`and coalesce((s.data->'risk'->>'creatorPct')::numeric, 0) <= ${qy.maxCreatorPct}::numeric` : sql``}
          ${qy.hasSocials === '1' ? sql`and t.socials <> '{}'::jsonb` : qy.hasSocials === '0' ? sql`and t.socials = '{}'::jsonb` : sql``}
          ${q ? sql`and (lower(t.symbol) like ${`%${likeEscape(q)}%`} or lower(t.name) like ${`%${likeEscape(q)}%`})` : sql``}
        order by ${order} limit ${Math.min(100, th.limit)}`;
      return rows.map(tokenWithStatsFromRow);
    },
  );

  app.get(
    '/trending',
    {
      schema: {
        tags: ['tokens'],
        querystring: z.object({ window: S.WindowSchema.default('h1'), limit: zLimit(20, 100) }),
        response: { 200: z.array(S.TokenWithStatsSchema) },
      },
    },
    async (req) => {
      const rows = await sql<Array<{ ta: string }>>`
        select ts.ta from trending_scores ts
        where ts.win = ${req.query.window}
          and not exists (select 1 from hidden h where h.kind = 'token' and h.id = ts.ta)
        order by ts.score desc, ts.ta limit ${req.query.limit}`;
      return fetchTokens(
        sql,
        rows.map((r) => r.ta),
      );
    },
  );

  // ---------------------------------------------------------------- screener (P12)
  app.get(
    '/boosts',
    {
      schema: {
        tags: ['tokens'],
        querystring: z.object({ limit: zLimit(10, 50) }),
        response: { 200: z.array(S.BoostedTokenSchema) },
      },
    },
    async (req) => {
      // Display only: the Top boosted row. trending_scores and Pulse never read token_boosts.
      const rows = await sql<Array<{ ta: string; score: string }>>`
        select b.ta, (${boostWeight})::text as score from token_boosts b
        where b.ts > now() - interval '30 days'
          and not exists (select 1 from hidden h where h.kind = 'token' and h.id = b.ta)
        group by b.ta
        having ${boostWeight} >= 10000
        order by ${boostWeight} desc, b.ta limit ${req.query.limit}`;
      const tokens = await fetchTokens(
        sql,
        rows.map((r) => r.ta),
      );
      const score = new Map(rows.map((r) => [r.ta, boostScoreOf(r.score)]));
      return tokens
        .map((t) => ({ token: t, boostScore: score.get(t.ta ?? '') ?? 0 }))
        .filter((b) => b.boostScore > 0);
    },
  );

  const MARKET_STATS_TTL_S = 10;
  app.get(
    '/stats/market',
    { schema: { tags: ['tokens'], response: { 200: S.MarketStatsSchema } } },
    async (_req, reply) => {
      reply.header('cache-control', `public, max-age=${MARKET_STATS_TTL_S}`);
      const cached = await d.redis.get(KEYS.marketStats);
      if (cached) return JSON.parse(cached) as T.MarketStats;
      const since = new Date(Date.now() - 86_400_000);
      const [tr] = await sql<
        Array<{ volume: string; trades: number; buys: number; sells: number; traders: number }>
      >`
        select coalesce(sum(quote_amount), 0)::text as volume, count(*)::int as trades,
          (count(*) filter (where side = 'buy'))::int as buys,
          (count(*) filter (where side = 'sell'))::int as sells,
          count(distinct trader)::int as traders
        from trades where ts > ${since}`;
      const [tk] = await sql<Array<{ created: number; graduated: number }>>`
        select (select count(*)::int from tokens where created_at > ${since}) as created,
          (select count(*)::int from curves where complete and graduated_at > ${since}) as graduated`;
      const out: T.MarketStats = {
        volumeQuote: quoteDec(BigInt(tr?.volume ?? '0')),
        trades: tr?.trades ?? 0,
        buys: tr?.buys ?? 0,
        sells: tr?.sells ?? 0,
        traders: tr?.traders ?? 0,
        newTokens: tk?.created ?? 0,
        graduated: tk?.graduated ?? 0,
        updatedAt: Date.now(),
      };
      await d.redis.set(KEYS.marketStats, JSON.stringify(out), 'EX', MARKET_STATS_TTL_S);
      return out;
    },
  );

  // ---------------------------------------------------------------- pools
  app.get(
    '/pools',
    {
      schema: {
        tags: ['pools'],
        querystring: z.object({
          sort: z.enum(['tvl', 'volume24h', 'new']).default('tvl'),
          cursor: zCursor,
          limit: zLimit(50, 200),
        }),
        response: { 200: S.pageOf(S.PoolSchema) },
      },
    },
    async (req) => {
      const key = {
        tvl: sql`coalesce(ps.tvl, 0)`,
        volume24h: sql`coalesce(ps.volume_h24, 0)`,
        new: sql`p.id::numeric`,
      }[req.query.sort];
      const c = decodeCursor<[string, number]>(req.query.cursor, ['s', 'n']);
      const rows = await sql<Array<PoolRow & { sort_key: string }>>`
        select x.* from (
          select p.id, p.denom0, p.denom1, p.reserve0, p.reserve1, p.fee_bps, p.lp_denom, p.total_shares,
            p.source, p.creator, p.created_at, ps.data as stats_data, (${key})::text as sort_key, ${key} as k
          from pools p left join pool_stats ps on ps.pool_id = p.id) x
        ${c ? sql`where (x.k, x.id) < (${c[0]}::numeric, ${c[1]})` : sql``}
        order by x.k desc, x.id desc limit ${req.query.limit + 1}`;
      return toPage(rows, req.query.limit, poolFromRow, (r) => [r.sort_key, r.id]);
    },
  );
  app.get(
    '/pools/:id',
    {
      schema: {
        tags: ['pools'],
        params: z.object({ id: z.coerce.number().int().min(1) }),
        response: { 200: S.PoolSchema },
      },
    },
    async (req) => {
      const [p] = await sql<PoolRow[]>`${poolSelect(sql)} where p.id = ${req.params.id}`;
      if (!p) throw notFound('pool not found');
      return poolFromRow(p);
    },
  );
  app.get(
    '/pools/:id/candles',
    {
      schema: {
        tags: ['pools'],
        params: z.object({ id: z.coerce.number().int().min(1) }),
        querystring: z.object({
          tf: S.TimeframeSchema,
          from: z.coerce.number().int().min(0).optional(),
          to: z.coerce.number().int().min(0).optional(),
        }),
        response: { 200: z.array(S.CandleSchema) },
      },
    },
    async (req) => {
      const [p] = await sql<
        Array<{ id: number }>
      >`select id from pools where id = ${req.params.id}`;
      if (!p) throw notFound('pool not found');
      return candlesOf(d, `pool:${req.params.id}`, req.query.tf, req.query.from, req.query.to);
    },
  );
}
