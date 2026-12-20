/**
 * Stats worker (P06 §1, §3): every second it rebuilds `token_stats` for the tokens the ingester
 * marked dirty (and, every 30 s, for every token traded in the last 25 h so sliding windows move
 * without trades), then trending scores, pulse columns, pool and collection stats and the network
 * status. WS: `token:{ta}` (at most once per tick), `tokens:new`, `pulse:{col}`, `status`.
 *
 * All amounts stay BigInt / decimal strings; only ranking scores (trending) are floats.
 */
import { performance } from 'node:perf_hooks';
import { DENOM, SIM_USD_RATE } from '@degen/config';
import { ratioToDec } from '@degen/sdk/amount';
import type * as T from '@degen/types';
import {
  DEFAULT_PULSE,
  DEFAULT_TRENDING,
  KEYS,
  MODULE_ADDRESS,
  ch,
  fetchTokens,
  maxDec,
  mulDec,
  normAmount,
  normDec,
  pct,
  pctChange,
  priceOf,
  publishWs,
  pulseColumn,
  quoteDec,
  trendingScore,
  valueOf,
  valueQuoteBase,
  type Logger,
  type PulseCol,
  type PulseThresholds,
  type Redis,
  type Sql,
  type TrendingWeights,
  type WsPublish,
} from '@degen/service-shared';
import type { IndexerMetrics } from './metrics.ts';

const QUOTE = DENOM.base;
const WINDOWS = ['m5', 'h1', 'h6', 'h24'] as const satisfies readonly T.Window[];
const WINDOW_MS: Record<T.Window, number> = {
  m5: 300_000,
  h1: 3_600_000,
  h6: 21_600_000,
  h24: 86_400_000,
};
const MAX_TOKENS_PER_TICK = 500;
const MODULES = Object.values(MODULE_ADDRESS);

export interface StatsDeps {
  sql: Sql;
  redis: Redis;
  log: Logger;
  metrics: IndexerMetrics;
  intervalMs: number;
}

interface TokenBase {
  ta: string;
  denom: string;
  creator: string | null;
  decimals: number;
  total_supply: string;
  created_height: number;
  created_at: Date;
  status: T.Token['status'];
  last_price: string | null;
  ath_price: string;
  burned: string;
  holders: number;
  top10: string;
  creator_bal: string;
  snipers: number;
  sniper_bal: string;
  insider_bal: string;
  bundle_bought: string;
  creator_sold: boolean;
  hidden: boolean;
  c_v_quote: string | null;
  c_v_token: string | null;
  c_r_quote: string | null;
  c_r_token: string | null;
  c_progress_bps: number | null;
  c_complete: boolean | null;
  c_graduated_pool_id: number | null;
  c_graduated_at: Date | null;
  c_creator_fees: string | null;
}

interface WindowRow {
  ta: string;
  [k: string]: string | number;
}

const zero = <V>(v: () => V): Record<T.Window, V> => ({ m5: v(), h1: v(), h6: v(), h24: v() });

export class StatsWorker {
  private trending: TrendingWeights = DEFAULT_TRENDING;
  private pulse: PulseThresholds = DEFAULT_PULSE;
  private readonly pulseCols = new Map<string, PulseCol>();
  private queue: string[] = [];
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  private last = { config: 0, full: 0, pulse: 0, status: 0, pools: 0, collections: 0 };

  constructor(private readonly d: StatsDeps) {}

  start(): void {
    const loop = async () => {
      if (this.stopped) return;
      const t0 = performance.now();
      try {
        await this.tick();
      } catch (e) {
        this.d.log.error({ err: (e as Error).stack }, 'stats tick failed');
      }
      const ms = performance.now() - t0;
      this.d.metrics.statsMs.observe(ms);
      if (!this.stopped) this.timer = setTimeout(loop, Math.max(0, this.d.intervalMs - ms));
    };
    this.timer = setTimeout(loop, 0);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      if (now - this.last.config > 30_000) await this.loadConfig(now);
      if (now - this.last.full > 30_000) {
        this.last.full = now;
        const rows = await this.d.sql<Array<{ ta: string }>>`
          select ta from tokens where last_trade_at > ${new Date(now - 25 * 3_600_000)} order by last_trade_at desc limit 5000`;
        const queued = new Set(this.queue);
        for (const r of rows) if (!queued.has(r.ta)) this.queue.push(r.ta);
      }
      const dirty = await this.popSet(KEYS.dirtyTokens, MAX_TOKENS_PER_TICK);
      const fresh = await this.popSet(KEYS.newTokens, MAX_TOKENS_PER_TICK);
      const tas = new Set([...fresh, ...dirty]);
      while (tas.size < MAX_TOKENS_PER_TICK && this.queue.length)
        tas.add(this.queue.shift() as string);
      if (tas.size) await this.updateTokens([...tas], new Set(fresh), now);
      if (now - this.last.pulse > 5_000) {
        const silent = this.last.pulse === 0;
        this.last.pulse = now;
        await this.sweepPulse(now, silent);
      }
      if (now - this.last.status > 2_000) {
        this.last.status = now;
        await this.publishStatus(now);
      }
      const pools = (await this.popSet(KEYS.dirtyPools, 1000)).map(Number);
      if (now - this.last.pools > 60_000) {
        this.last.pools = now;
        const rows = await this.d.sql<Array<{ id: number }>>`
          select distinct pool_id as id from pool_swaps where ts > ${new Date(now - 25 * 3_600_000)}`;
        for (const r of rows) pools.push(r.id);
      }
      if (pools.length) await this.updatePools([...new Set(pools)], now);
      const cols = await this.popSet(KEYS.dirtyCollections, 1000);
      if (now - this.last.collections > 60_000) {
        this.last.collections = now;
        const rows = await this.d.sql<
          Array<{ address: string }>
        >`select address from nft_collections`;
        for (const r of rows) cols.push(r.address);
      }
      if (cols.length) await this.updateCollections([...new Set(cols)], now);
    } finally {
      this.running = false;
    }
  }

  private async popSet(key: string, count: number): Promise<string[]> {
    const res = await this.d.redis.spop(key, count);
    return Array.isArray(res) ? res : res ? [res] : [];
  }

  private async loadConfig(now: number): Promise<void> {
    this.last.config = now;
    const rows = await this.d.sql<Array<{ key: string; value: Record<string, number> }>>`
      select key, value from config where key in ('trending', 'pulse')`;
    for (const r of rows) {
      if (r.key === 'trending') this.trending = { ...DEFAULT_TRENDING, ...numbers(r.value) };
      if (r.key === 'pulse') this.pulse = { ...DEFAULT_PULSE, ...numbers(r.value) };
    }
  }

  // ------------------------------------------------------------------ tokens

  /** Lowest height of each window (trades at or above it are inside the window). */
  private async windowHeights(now: number): Promise<Record<T.Window, number>> {
    const [r] = await this.d.sql<Array<Record<T.Window | 'top', number | null>>>`
      select
        (select min(height) from blocks where time >= ${new Date(now - WINDOW_MS.m5)}) as m5,
        (select min(height) from blocks where time >= ${new Date(now - WINDOW_MS.h1)}) as h1,
        (select min(height) from blocks where time >= ${new Date(now - WINDOW_MS.h6)}) as h6,
        (select min(height) from blocks where time >= ${new Date(now - WINDOW_MS.h24)}) as h24,
        (select coalesce(max(height), 0) + 1 from blocks) as top`;
    const top = Number(r?.top ?? 1);
    return {
      m5: Number(r?.m5 ?? top),
      h1: Number(r?.h1 ?? top),
      h6: Number(r?.h6 ?? top),
      h24: Number(r?.h24 ?? top),
    };
  }

  async computeTokenStats(
    tas: string[],
    now: number,
  ): Promise<
    Map<string, { stats: T.TokenStats; base: TokenBase; scores: Record<T.Window, number> }>
  > {
    const { sql } = this.d;
    const out = new Map<
      string,
      { stats: T.TokenStats; base: TokenBase; scores: Record<T.Window, number> }
    >();
    if (tas.length === 0) return out;
    const h = await this.windowHeights(now);
    const sniperBlocks = await this.sniperBlocks();
    const bases = await sql<TokenBase[]>`
      with t as (
        select tk.*, coalesce((select amount from balances where address = ${MODULE_ADDRESS.burn} and denom = tk.denom), 0) as burned_amt
        from tokens tk where tk.ta = any(${tas}::text[])
      ), snipers as (
        select t.ta, array(select distinct tr.trader from trades tr where tr.ta = t.ta and tr.side = 'buy'
          and tr.height <= t.created_height + ${sniperBlocks} and tr.trader is distinct from t.creator) as list
        from t
      )
      select t.ta, t.denom, t.creator, t.decimals, t.total_supply::text, t.created_height, t.created_at, t.status,
        t.last_price::text, t.ath_price::text, t.burned_amt::text as burned,
        (select count(*) from balances b where b.denom = t.denom and b.amount > 0 and b.address <> all(${MODULES}::text[]))::int as holders,
        (select coalesce(sum(x.amount), 0) from (select amount from balances b where b.denom = t.denom and b.amount > 0
           and b.address <> all(${MODULES}::text[]) order by amount desc limit 10) x)::text as top10,
        coalesce((select amount from balances b where b.denom = t.denom and b.address = t.creator), 0)::text as creator_bal,
        cardinality(s.list) as snipers,
        (select coalesce(sum(b.amount), 0) from balances b where b.denom = t.denom and b.address = any(s.list))::text as sniper_bal,
        (select coalesce(sum(b.amount), 0) from balances b join address_meta m on m.address = b.address
           where b.denom = t.denom and b.amount > 0 and m.first_funder = t.creator and b.address <> t.creator)::text as insider_bal,
        (select coalesce(sum(tr.token_amount), 0) from trades tr where tr.ta = t.ta and tr.side = 'buy'
           and tr.height = t.created_height and tr.trader = any(t.bundlers))::text as bundle_bought,
        exists (select 1 from trades tr where tr.ta = t.ta and tr.side = 'sell' and tr.trader = t.creator) as creator_sold,
        exists (select 1 from hidden hd where hd.kind = 'token' and hd.id = t.ta) as hidden,
        c.v_quote::text as c_v_quote, c.v_token::text as c_v_token, c.r_quote::text as c_r_quote, c.r_token::text as c_r_token,
        c.progress_bps as c_progress_bps, c.complete as c_complete, c.graduated_pool_id as c_graduated_pool_id,
        c.graduated_at as c_graduated_at, c.creator_fees_accrued::text as c_creator_fees
      from t join snipers s on s.ta = t.ta left join curves c on c.ta = t.ta`;
    if (bases.length === 0) return out;
    const windows = await sql<WindowRow[]>`
      select ta,
        coalesce(sum(quote_amount) filter (where height >= ${h.m5}), 0)::text as v_m5,
        coalesce(sum(quote_amount) filter (where height >= ${h.h1}), 0)::text as v_h1,
        coalesce(sum(quote_amount) filter (where height >= ${h.h6}), 0)::text as v_h6,
        coalesce(sum(quote_amount), 0)::text as v_h24,
        (count(*) filter (where side = 'buy' and height >= ${h.m5}))::int as b_m5,
        (count(*) filter (where side = 'buy' and height >= ${h.h1}))::int as b_h1,
        (count(*) filter (where side = 'buy' and height >= ${h.h6}))::int as b_h6,
        (count(*) filter (where side = 'buy'))::int as b_h24,
        (count(*) filter (where side = 'sell' and height >= ${h.m5}))::int as s_m5,
        (count(*) filter (where side = 'sell' and height >= ${h.h1}))::int as s_h1,
        (count(*) filter (where side = 'sell' and height >= ${h.h6}))::int as s_h6,
        (count(*) filter (where side = 'sell'))::int as s_h24,
        (count(distinct trader) filter (where height >= ${h.m5}))::int as k_m5,
        (count(distinct trader) filter (where height >= ${h.h1}))::int as k_h1,
        (count(distinct trader) filter (where height >= ${h.h6}))::int as k_h6,
        (count(distinct trader))::int as k_h24,
        coalesce(sum(quote_amount) filter (where side = 'buy' and height >= ${h.m5}), 0)::text as vb_m5,
        coalesce(sum(quote_amount) filter (where side = 'buy' and height >= ${h.h1}), 0)::text as vb_h1,
        coalesce(sum(quote_amount) filter (where side = 'buy' and height >= ${h.h6}), 0)::text as vb_h6,
        coalesce(sum(quote_amount) filter (where side = 'buy'), 0)::text as vb_h24,
        (count(distinct trader) filter (where side = 'buy' and height >= ${h.m5}))::int as kb_m5,
        (count(distinct trader) filter (where side = 'buy' and height >= ${h.h1}))::int as kb_h1,
        (count(distinct trader) filter (where side = 'buy' and height >= ${h.h6}))::int as kb_h6,
        (count(distinct trader) filter (where side = 'buy'))::int as kb_h24,
        (count(distinct trader) filter (where side = 'sell' and height >= ${h.m5}))::int as ks_m5,
        (count(distinct trader) filter (where side = 'sell' and height >= ${h.h1}))::int as ks_h1,
        (count(distinct trader) filter (where side = 'sell' and height >= ${h.h6}))::int as ks_h6,
        (count(distinct trader) filter (where side = 'sell'))::int as ks_h24
      from trades
      where ta = any(${tas}::text[]) and ts >= ${new Date(now - WINDOW_MS.h24 - 60_000)} and height >= ${h.h24}
      group by ta`;
    const winBy = new Map(windows.map((w) => [w.ta, w]));
    // Reference price of each window: last trade before it, or the first trade inside it (P06 §3).
    const refs = await sql<
      Array<{ ta: string; win: T.Window; before: string | null; first: string | null }>
    >`
      select x.ta, w.win,
        (select tr.price::text from trades tr where tr.ta = x.ta and tr.height < w.h
           order by tr.height desc, tr.tx_index desc, tr.event_index desc limit 1) as before,
        (select tr.price::text from trades tr where tr.ta = x.ta and tr.height >= w.h
           order by tr.height, tr.tx_index, tr.event_index limit 1) as first
      from unnest(${tas}::text[]) as x(ta)
      cross join (values ('m5', ${h.m5}::bigint), ('h1', ${h.h1}::bigint), ('h6', ${h.h6}::bigint), ('h24', ${h.h24}::bigint)) as w(win, h)`;
    const refBy = new Map(refs.map((r) => [`${r.ta}|${r.win}`, r.before ?? r.first]));
    const denoms = bases.map((b) => b.denom);
    const pools = await sql<
      Array<{ id: number; denom0: string; denom1: string; reserve0: string; reserve1: string }>
    >`
      select id, denom0, denom1, reserve0::text, reserve1::text from pools
      where (denom0 = ${QUOTE} and denom1 = any(${denoms}::text[])) or (denom1 = ${QUOTE} and denom0 = any(${denoms}::text[]))`;
    const poolsBy = new Map<string, Array<{ id: number; quote: bigint; token: bigint }>>();
    for (const p of pools) {
      const tokenSide = p.denom0 === QUOTE ? p.denom1 : p.denom0;
      const quote = BigInt(p.denom0 === QUOTE ? p.reserve0 : p.reserve1);
      const token = BigInt(p.denom0 === QUOTE ? p.reserve1 : p.reserve0);
      poolsBy.set(tokenSide, [...(poolsBy.get(tokenSide) ?? []), { id: p.id, quote, token }]);
    }

    for (const b of bases) {
      const w = winBy.get(b.ta);
      const tokPools = (poolsBy.get(b.denom) ?? []).sort((x, y) =>
        y.quote > x.quote ? 1 : y.quote < x.quote ? -1 : x.id - y.id,
      );
      const top = tokPools[0] ?? null;
      const onCurve = b.c_v_quote !== null && b.c_complete === false;
      let price = b.last_price !== null ? normDec(b.last_price) : '0';
      if (b.last_price === null) {
        if (onCurve)
          price = priceOf(BigInt(b.c_v_quote as string), BigInt(b.c_v_token as string), b.decimals);
        else if (top) price = priceOf(top.quote, top.token, b.decimals);
      }
      const supply = BigInt(b.total_supply);
      const burned = BigInt(b.burned);
      const circ = supply > burned ? supply - burned : 0n;
      const liquidity = onCurve
        ? quoteDec(BigInt(b.c_r_quote as string))
        : quoteDec(2n * tokPools.reduce((s, p) => s + p.quote, 0n));
      const change = zero(() => '0');
      const volume = zero(() => '0');
      const txns = zero(() => ({ buys: 0, sells: 0 }));
      const makers = zero(() => 0);
      const volumeBuy = zero(() => '0');
      const buyers = zero(() => 0);
      const sellers = zero(() => 0);
      for (const win of WINDOWS) {
        const ref = refBy.get(`${b.ta}|${win}`);
        change[win] = ref && b.last_price !== null ? pctChange(ref, price) : '0';
        if (w) {
          volume[win] = quoteDec(BigInt(String(w[`v_${win}`])));
          txns[win] = { buys: Number(w[`b_${win}`]), sells: Number(w[`s_${win}`]) };
          makers[win] = Number(w[`k_${win}`]);
          volumeBuy[win] = quoteDec(BigInt(String(w[`vb_${win}`])));
          buyers[win] = Number(w[`kb_${win}`]);
          sellers[win] = Number(w[`ks_${win}`]);
        }
      }
      const curve: T.CurveState | null =
        b.c_v_quote === null
          ? null
          : {
              progressBps: b.c_progress_bps ?? 0,
              vQuote: normAmount(b.c_v_quote),
              vToken: normAmount(b.c_v_token),
              rQuote: normAmount(b.c_r_quote),
              rToken: normAmount(b.c_r_token),
              complete: b.c_complete ?? false,
              graduatedPoolId: b.c_graduated_pool_id,
              graduatedAt: b.c_graduated_at ? b.c_graduated_at.getTime() : null,
              creatorFeesAccrued: normAmount(b.c_creator_fees),
            };
      const hasCreator = b.creator !== null;
      const stats: T.TokenStats = {
        ta: b.ta,
        priceQuote: price,
        priceUsdSim: SIM_USD_RATE ? mulDec(price, SIM_USD_RATE) : null,
        mcapQuote: valueOf(price, circ, b.decimals),
        liquidityQuote: liquidity,
        holders: b.holders,
        change,
        volumeQuote: volume,
        txns,
        makers,
        volumeBuyQuote: volumeBuy,
        buyers,
        sellers,
        curve,
        topPoolId: top?.id ?? null,
        risk: {
          creatorPct: hasCreator ? pct(BigInt(b.creator_bal), circ) : '0',
          top10Pct: pct(BigInt(b.top10), circ),
          snipers: b.snipers,
          snipersPct: pct(BigInt(b.sniper_bal), circ),
          bundlePct: hasCreator ? pct(BigInt(b.bundle_bought), circ) : null,
          insidersPct: hasCreator ? pct(BigInt(b.insider_bal), circ) : null,
          creatorSold: b.creator_sold,
        },
        athPriceQuote: maxDec(normDec(b.ath_price), price),
        updatedAt: now,
      };
      const ageMs = now - b.created_at.getTime();
      const scores = zero(() => 0);
      for (const win of WINDOWS)
        scores[win] = trendingScore(
          {
            volumeQuote: volume[win],
            txns: txns[win].buys + txns[win].sells,
            makers: makers[win],
            changePct: change[win],
            ageMs,
          },
          this.trending,
        );
      out.set(b.ta, { stats, base: b, scores });
    }
    return out;
  }

  private async sniperBlocks(): Promise<number> {
    const [r] = await this.d.sql<
      Array<{ value: { sniperBlocks?: number } }>
    >`select value from config where key = 'risk'`;
    const n = Number(r?.value?.sniperBlocks);
    return Number.isInteger(n) && n >= 0 ? n : 2;
  }

  private async updateTokens(tas: string[], fresh: Set<string>, now: number): Promise<void> {
    const { sql, redis } = this.d;
    const computed = await this.computeTokenStats(tas, now);
    if (computed.size === 0) return;
    const list = [...computed.values()];
    await sql`
      insert into token_stats (ta, data, price, mcap, liquidity, volume_h24, change_h1, change_h24, holders, updated_at)
      select x.ta, x.data::jsonb, x.p, x.m, x.l, x.v, x.c1, x.c24, x.h, now()
      from unnest(${list.map((x) => x.stats.ta)}::text[], ${list.map((x) => JSON.stringify(x.stats))}::text[],
        ${list.map((x) => x.stats.priceQuote)}::numeric[], ${list.map((x) => x.stats.mcapQuote)}::numeric[],
        ${list.map((x) => x.stats.liquidityQuote)}::numeric[], ${list.map((x) => x.stats.volumeQuote.h24)}::numeric[],
        ${list.map((x) => x.stats.change.h1)}::numeric[], ${list.map((x) => x.stats.change.h24)}::numeric[],
        ${list.map((x) => x.stats.holders)}::int[]) as x(ta, data, p, m, l, v, c1, c24, h)
      on conflict (ta) do update set data = excluded.data, price = excluded.price, mcap = excluded.mcap,
        liquidity = excluded.liquidity, volume_h24 = excluded.volume_h24, change_h1 = excluded.change_h1,
        change_h24 = excluded.change_h24, holders = excluded.holders, updated_at = excluded.updated_at`;
    const tsTa: string[] = [];
    const tsWin: string[] = [];
    const tsScore: number[] = [];
    for (const x of list)
      for (const win of WINDOWS) {
        tsTa.push(x.stats.ta);
        tsWin.push(win);
        tsScore.push(x.scores[win]);
      }
    await sql`
      insert into trending_scores (ta, win, score)
      select * from unnest(${tsTa}::text[], ${tsWin}::text[], ${tsScore}::float8[])
      on conflict (ta, win) do update set score = excluded.score`;

    const msgs: WsPublish[] = [];
    for (const x of list) msgs.push({ ch: ch.token(x.stats.ta), data: x.stats });
    const pulseChanged: string[] = [];
    for (const x of list) {
      const col = this.columnOf(x.base, x.stats, now);
      const old = this.pulseCols.get(x.stats.ta) ?? null;
      // moved between columns, or still in one: both need a message (upsert carries the new stats)
      if (col !== old || col !== null) pulseChanged.push(x.stats.ta);
    }
    const needFull = [
      ...new Set([...pulseChanged, ...[...fresh].filter((ta) => computed.has(ta))]),
    ];
    const full = new Map((await fetchTokens(sql, needFull)).map((t) => [t.ta as string, t]));
    for (const ta of fresh) {
      const t = full.get(ta);
      if (t && !t.hidden) msgs.push({ ch: ch.tokensNew, data: t });
    }
    for (const ta of pulseChanged) {
      const x = computed.get(ta);
      const t = full.get(ta);
      if (!x || !t) continue;
      this.pulseMsgs(ta, this.columnOf(x.base, x.stats, now), t, msgs);
    }
    await publishWs(redis, msgs);
  }

  private columnOf(b: TokenBase, s: T.TokenStats, now: number): PulseCol | null {
    return pulseColumn(
      {
        onCurve: s.curve !== null && !s.curve.complete,
        progressBps: s.curve?.progressBps ?? 0,
        createdAt: b.created_at.getTime(),
        graduatedAt: s.curve?.graduatedAt ?? null,
        hidden: b.hidden,
      },
      now,
      this.pulse,
    );
  }

  /** remove from the old column, upsert into the new one (02 §4 `pulse:*`). */
  private pulseMsgs(
    ta: string,
    col: PulseCol | null,
    item: T.TokenWithStats,
    msgs: WsPublish[],
  ): void {
    const old = this.pulseCols.get(ta) ?? null;
    if (old && old !== col)
      msgs.push({ ch: ch.pulse(old), data: { op: 'remove', item } satisfies T.PulseUpdate });
    if (col) {
      msgs.push({ ch: ch.pulse(col), data: { op: 'upsert', item } satisfies T.PulseUpdate });
      this.pulseCols.set(ta, col);
    } else this.pulseCols.delete(ta);
  }

  /** Time-based moves (new → out after 60 min, migrated → out after 24 h, hidden). */
  private async sweepPulse(now: number, silent: boolean): Promise<void> {
    const { sql, redis } = this.d;
    const rows = await sql<
      Array<{
        ta: string;
        created_at: Date;
        complete: boolean;
        progress_bps: number;
        graduated_at: Date | null;
        hidden: boolean;
      }>
    >`
      select t.ta, t.created_at, c.complete, c.progress_bps, c.graduated_at,
        exists (select 1 from hidden h where h.kind = 'token' and h.id = t.ta) as hidden
      from tokens t join curves c on c.ta = t.ta
      where (not c.complete and (t.created_at > ${new Date(now - this.pulse.newMaxAgeMin * 60_000 - 60_000)}
               or c.progress_bps >= ${this.pulse.stretchMinProgressBps}))
         or (c.complete and c.graduated_at > ${new Date(now - this.pulse.migratedMaxAgeHours * 3_600_000 - 60_000)})
         or t.ta = any(${[...this.pulseCols.keys()]}::text[])`;
    const next = new Map<string, PulseCol | null>();
    for (const r of rows)
      next.set(
        r.ta,
        pulseColumn(
          {
            onCurve: !r.complete,
            progressBps: r.progress_bps,
            createdAt: r.created_at.getTime(),
            graduatedAt: r.graduated_at ? r.graduated_at.getTime() : null,
            hidden: r.hidden,
          },
          now,
          this.pulse,
        ),
      );
    for (const ta of this.pulseCols.keys()) if (!next.has(ta)) next.set(ta, null);
    const changed = [...next].filter(([ta, col]) => (this.pulseCols.get(ta) ?? null) !== col);
    if (changed.length === 0) return;
    if (silent) {
      for (const [ta, col] of changed) if (col) this.pulseCols.set(ta, col);
      return;
    }
    const items = new Map(
      (
        await fetchTokens(
          sql,
          changed.map(([ta]) => ta),
        )
      ).map((t) => [t.ta as string, t]),
    );
    const msgs: WsPublish[] = [];
    for (const [ta, col] of changed) {
      const item = items.get(ta);
      if (item) this.pulseMsgs(ta, col, item, msgs);
      else this.pulseCols.delete(ta);
    }
    await publishWs(redis, msgs);
  }

  // ------------------------------------------------------------------ pools

  async computePoolStats(
    ids: number[],
    now: number,
  ): Promise<Map<number, { stats: T.Pool['stats']; tvl: string; volume: string }>> {
    const { sql } = this.d;
    const out = new Map<number, { stats: T.Pool['stats']; tvl: string; volume: string }>();
    if (ids.length === 0) return out;
    const since = new Date(now - WINDOW_MS.h24);
    const pools = await sql<
      Array<{ id: number; denom0: string; denom1: string; reserve0: string; reserve1: string }>
    >`
      select id, denom0, denom1, reserve0::text, reserve1::text from pools where id = any(${ids}::bigint[])`;
    const flows = await sql<
      Array<{
        pool_id: number;
        denom_in: string;
        denom_out: string;
        amount_in: string;
        amount_out: string;
        fee: string;
        lp_fee: string;
      }>
    >`
      select pool_id, denom_in, denom_out, sum(amount_in)::text as amount_in, sum(amount_out)::text as amount_out,
        sum(fee_amount)::text as fee, sum(fee_amount - protocol_fee)::text as lp_fee
      from pool_swaps where pool_id = any(${ids}::bigint[]) and ts >= ${since}
      group by pool_id, denom_in, denom_out`;
    const denoms = new Set<string>();
    for (const p of pools)
      for (const d of [p.denom0, p.denom1]) if (d.startsWith('t/')) denoms.add(d);
    const prices = new Map<string, { price: string; decimals: number }>();
    if (denoms.size) {
      const rows = await sql<Array<{ denom: string; decimals: number; price: string | null }>>`
        select t.denom, t.decimals, coalesce(s.price, t.last_price)::text as price
        from tokens t left join token_stats s on s.ta = t.ta where t.denom = any(${[...denoms]}::text[])`;
      for (const r of rows)
        if (r.price !== null) prices.set(r.denom, { price: r.price, decimals: r.decimals });
    }
    /** value of `amount` of `denom` in udegen, 0n when unknown */
    const quoteOf = (denom: string, amount: bigint): bigint => {
      if (denom === QUOTE) return amount;
      const p = prices.get(denom);
      return p ? valueQuoteBase(p.price, amount, p.decimals) : 0n;
    };
    for (const p of pools) {
      const r0 = BigInt(p.reserve0);
      const r1 = BigInt(p.reserve1);
      const tvl =
        p.denom0 === QUOTE
          ? 2n * r0
          : p.denom1 === QUOTE
            ? 2n * r1
            : quoteOf(p.denom0, r0) + quoteOf(p.denom1, r1);
      let volume = 0n;
      let fees = 0n;
      let lpFees = 0n;
      for (const f of flows) {
        if (f.pool_id !== p.id) continue;
        volume +=
          f.denom_in === QUOTE
            ? BigInt(f.amount_in)
            : f.denom_out === QUOTE
              ? BigInt(f.amount_out)
              : quoteOf(f.denom_in, BigInt(f.amount_in));
        fees += quoteOf(f.denom_in, BigInt(f.fee));
        lpFees += quoteOf(f.denom_in, BigInt(f.lp_fee));
      }
      const stats: T.Pool['stats'] = {
        tvlQuote: quoteDec(tvl),
        volumeQuote24h: quoteDec(volume),
        feesQuote24h: quoteDec(fees),
        aprPct: tvl > 0n ? ratioToDec(lpFees * 365n * 100n, tvl, 4) : null,
      };
      out.set(p.id, { stats, tvl: stats.tvlQuote, volume: stats.volumeQuote24h });
    }
    return out;
  }

  private async updatePools(ids: number[], now: number): Promise<void> {
    const computed = await this.computePoolStats(ids, now);
    const list = [...computed];
    if (list.length === 0) return;
    await this.d.sql`
      insert into pool_stats (pool_id, data, tvl, volume_h24, updated_at)
      select x.id, x.d::jsonb, x.t, x.v, now() from unnest(${list.map(([id]) => id)}::bigint[],
        ${list.map(([, s]) => JSON.stringify(s.stats))}::text[], ${list.map(([, s]) => s.tvl)}::numeric[],
        ${list.map(([, s]) => s.volume)}::numeric[]) as x(id, d, t, v)
      on conflict (pool_id) do update set data = excluded.data, tvl = excluded.tvl, volume_h24 = excluded.volume_h24,
        updated_at = excluded.updated_at`;
  }

  // ------------------------------------------------------------------ NFT collections

  async computeCollectionStats(
    addrs: string[],
    now: number,
  ): Promise<Map<string, T.NftCollection['stats'] & { trending: number }>> {
    const out = new Map<string, T.NftCollection['stats'] & { trending: number }>();
    if (addrs.length === 0) return out;
    const nowD = new Date(now);
    const since = (ms: number) => new Date(now - ms);
    const H = 3_600_000;
    const span: Record<T.NftWindow, number> = { h1: H, h24: 24 * H, d7: 7 * 24 * H };
    type WinCols = Record<`v_${T.NftWindow}` | `pv_${T.NftWindow}`, string> &
      Record<`n_${T.NftWindow}` | `pn_${T.NftWindow}`, number>;
    const rows = await this.d.sql<
      Array<
        {
          address: string;
          floor: string | null;
          listed: number;
          owners: number;
          vol_all: string;
        } & WinCols
      >
    >`
      with sales as (
        select s.collection,
          coalesce(sum(s.price), 0)::text as vol_all,
          coalesce(sum(s.price) filter (where s.ts >= ${since(span.h1)}), 0)::text as v_h1,
          (count(*) filter (where s.ts >= ${since(span.h1)}))::int as n_h1,
          coalesce(sum(s.price) filter (where s.ts >= ${since(2 * span.h1)} and s.ts < ${since(span.h1)}), 0)::text as pv_h1,
          (count(*) filter (where s.ts >= ${since(2 * span.h1)} and s.ts < ${since(span.h1)}))::int as pn_h1,
          coalesce(sum(s.price) filter (where s.ts >= ${since(span.h24)}), 0)::text as v_h24,
          (count(*) filter (where s.ts >= ${since(span.h24)}))::int as n_h24,
          coalesce(sum(s.price) filter (where s.ts >= ${since(2 * span.h24)} and s.ts < ${since(span.h24)}), 0)::text as pv_h24,
          (count(*) filter (where s.ts >= ${since(2 * span.h24)} and s.ts < ${since(span.h24)}))::int as pn_h24,
          coalesce(sum(s.price) filter (where s.ts >= ${since(span.d7)}), 0)::text as v_d7,
          (count(*) filter (where s.ts >= ${since(span.d7)}))::int as n_d7,
          coalesce(sum(s.price) filter (where s.ts >= ${since(2 * span.d7)} and s.ts < ${since(span.d7)}), 0)::text as pv_d7,
          (count(*) filter (where s.ts >= ${since(2 * span.d7)} and s.ts < ${since(span.d7)}))::int as pn_d7
        from nft_sales s where s.collection = any(${addrs}::text[]) group by s.collection
      )
      select c.address,
        (select min(price)::text from nft_listings l where l.collection = c.address and l.active
           and (l.expires_at is null or l.expires_at > ${nowD})) as floor,
        (select count(*) from nft_listings l where l.collection = c.address and l.active
           and (l.expires_at is null or l.expires_at > ${nowD}))::int as listed,
        (select count(distinct owner) from nft_items i where i.collection = c.address)::int as owners,
        coalesce(x.vol_all, '0') as vol_all,
        coalesce(x.v_h1, '0') as v_h1, coalesce(x.n_h1, 0) as n_h1, coalesce(x.pv_h1, '0') as pv_h1, coalesce(x.pn_h1, 0) as pn_h1,
        coalesce(x.v_h24, '0') as v_h24, coalesce(x.n_h24, 0) as n_h24, coalesce(x.pv_h24, '0') as pv_h24, coalesce(x.pn_h24, 0) as pn_h24,
        coalesce(x.v_d7, '0') as v_d7, coalesce(x.n_d7, 0) as n_d7, coalesce(x.pv_d7, '0') as pv_d7, coalesce(x.pn_d7, 0) as pn_d7
      from nft_collections c left join sales x on x.collection = c.address
      where c.address = any(${addrs}::text[])`;
    for (const r of rows) {
      const windows = {} as Record<T.NftWindow, T.NftWindowStats>;
      for (const w of ['h1', 'h24', 'd7'] as const) {
        windows[w] = nftWindowStats(r[`v_${w}`], r[`n_${w}`], r[`pv_${w}`], r[`pn_${w}`]);
      }
      const h24 = windows.h24;
      const volDegen = Number(quoteDec(BigInt(h24.volume))); // ranking only
      out.set(r.address, {
        floor: r.floor === null ? null : normAmount(r.floor),
        volume24h: h24.volume,
        volumeAll: normAmount(r.vol_all),
        owners: r.owners,
        listed: r.listed,
        sales24h: h24.sales,
        change24hPct: h24.changePct,
        windows,
        trending: Math.log1p(Math.max(0, volDegen)) + 0.5 * Math.log1p(h24.sales),
      });
    }
    return out;
  }

  private async updateCollections(addrs: string[], now: number): Promise<void> {
    const computed = await this.computeCollectionStats(addrs, now);
    const list = [...computed];
    if (list.length === 0) return;
    await this.d.sql`
      insert into nft_collection_stats (address, data, floor, volume_h24, trending, updated_at)
      select x.a, x.d::jsonb, x.f, x.v, x.t, now() from unnest(${list.map(([a]) => a)}::text[],
        ${list.map(([, s]) => JSON.stringify({ ...s, trending: undefined }))}::text[], ${list.map(([, s]) => s.floor)}::numeric[],
        ${list.map(([, s]) => s.volume24h)}::numeric[], ${list.map(([, s]) => s.trending)}::float8[]) as x(a, d, f, v, t)
      on conflict (address) do update set data = excluded.data, floor = excluded.floor, volume_h24 = excluded.volume_h24,
        trending = excluded.trending, updated_at = excluded.updated_at`;
  }

  // ------------------------------------------------------------------ status

  async computeStatus(now: number): Promise<T.NetworkStatus> {
    const { sql, redis } = this.d;
    const [r] = await sql<
      Array<{
        chain_id: string;
        height: number;
        t_last: Date | null;
        t_old: Date | null;
        n_old: number | null;
        txs: number;
        validators: number;
      }>
    >`
      with s as (select chain_id, height from indexer_state where id = 1),
        last as (select height, time from blocks where height = (select height from s)),
        old as (select height, time from blocks where height = greatest((select height from s) - 100, 1))
      select s.chain_id, s.height, (select time from last) as t_last, (select time from old) as t_old,
        (select height from old) as n_old,
        (select coalesce(sum(tx_count), 0) from blocks where time > ${new Date(now - 60_000)})::int as txs,
        (select count(*) from validators where status = 'bonded')::int as validators
      from s`;
    const [chainHeight, infoRaw] = await Promise.all([
      redis.get(KEYS.chainHeight),
      redis.get(KEYS.chainInfo),
    ]);
    const info = infoRaw
      ? (JSON.parse(infoRaw) as { bonded: string; supply: string; bridgePaused: boolean })
      : null;
    const height = r?.height ?? 0;
    const span =
      r?.t_last && r.t_old && r.n_old !== null && height > r.n_old ? height - r.n_old : 0;
    const blockTimeMs =
      span > 0 && r?.t_last && r.t_old
        ? Math.round((r.t_last.getTime() - r.t_old.getTime()) / span)
        : 0;
    const chainH = Number(chainHeight ?? height);
    return {
      chainId: r?.chain_id ?? '',
      height,
      blockTimeMs,
      tps1m: Math.round(((r?.txs ?? 0) / 60) * 100) / 100,
      validators: r?.validators ?? 0,
      bondedPct: info ? pct(BigInt(info.bonded), BigInt(info.supply)) : '0',
      indexerLagBlocks: Math.max(0, chainH - height),
      paused: { bridge: info?.bridgePaused ?? false },
      ...(r?.t_last ? { blockTime: r.t_last.getTime() } : {}),
    };
  }

  private async publishStatus(now: number): Promise<void> {
    const status = await this.computeStatus(now);
    await this.d.redis.set(KEYS.statusLatest, JSON.stringify(status), 'PX', 30_000);
    await publishWs(this.d.redis, [{ ch: ch.status, data: status }]);
  }
}

function numbers(v: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v))
    if (typeof x === 'number' && Number.isFinite(x)) out[k] = x;
  return out;
}

/**
 * One collection window: volume and sales inside it, and the change of the average sale price
 * against the window before it (DECISIONS P06), null without sales in both.
 */
export function nftWindowStats(
  volume: string,
  sales: number,
  prevVolume: string,
  prevSales: number,
): T.NftWindowStats {
  const vol = BigInt(volume);
  const prev = BigInt(prevVolume);
  let changePct: string | null = null;
  if (sales > 0 && prevSales > 0 && prev > 0n) {
    const num = vol * BigInt(prevSales) - prev * BigInt(sales);
    changePct = ratioToDec(num * 100n, prev * BigInt(sales), 4);
  }
  return { volume: vol.toString(), sales, changePct };
}
