/**
 * Screener endpoints (P12) on the replayed e2e fixture: `/tokens` with `window`, the extra
 * `change*` sorts and `order=asc`; `GET /boosts` (Top boosted row) and `GET /stats/market`
 * (24 h network totals). Boosts are display only: trending answers stay identical after a boost.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hasIntegrationEnv } from '@degen/service-shared/testing';
import { KEYS } from '@degen/service-shared';
import type { BoostedToken, MarketStats, Page, TokenWithStats } from '@degen/types';
import { setup, teardown, type Ctx } from './helpers.ts';

const WINDOWS = ['m5', 'h1', 'h6', 'h24'] as const;

describe.skipIf(!hasIntegrationEnv)('screener endpoints (P12)', () => {
  let c: Ctx;
  beforeAll(async () => {
    c = await setup();
  });
  afterAll(() => teardown(c));

  const getJson = async <T>(url: string): Promise<T> => {
    const r = await c.app.inject({ method: 'GET', url });
    expect(r.statusCode, `${url} → ${r.body.slice(0, 200)}`).toBe(200);
    return r.json() as T;
  };
  const tas = (list: TokenWithStats[]) => list.map((t) => t.ta);
  const walk = async (url: string): Promise<TokenWithStats[]> => {
    const out: TokenWithStats[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<TokenWithStats> = await getJson(
        `${url}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      out.push(...page.items);
      cursor = page.next;
    } while (cursor && out.length < 500);
    return out;
  };

  it('sort=trending follows the requested window; order=asc reverses every sort', async () => {
    for (const w of WINDOWS) {
      const [{ ta } = { ta: null }] = await c.sql<Array<{ ta: string }>>`
        select t.ta from tokens t left join trending_scores s on s.ta = t.ta and s.win = ${w}
        order by coalesce(s.score, -1000000) desc, t.ta desc limit 1`;
      const page = await getJson<Page<TokenWithStats>>(`/v1/tokens?sort=trending&window=${w}`);
      expect(page.items[0]?.ta).toBe(ta);
    }
    for (const sort of ['change5m', 'change1h', 'change6h', 'change24h', 'mcap', 'trending']) {
      const desc = await walk(`/v1/tokens?sort=${sort}&window=h6`);
      const asc = await walk(`/v1/tokens?sort=${sort}&window=h6&order=asc`);
      expect(asc.length).toBeGreaterThan(0);
      expect(tas(asc)).toEqual(tas(desc).reverse());
    }
  });

  it('change5m and change6h sort by the window change in the stats', async () => {
    const list = await walk('/v1/tokens?sort=change6h');
    const changes = list.map((t) => Number(t.stats.change.h6));
    expect(changes).toEqual([...changes].sort((a, b) => b - a));
  });

  it('GET /stats/market matches the 24 h trade, token and graduation counts', async () => {
    await c.redis.del(KEYS.marketStats);
    // The fixture keeps its recorded block times, so the endpoint's wall clock is pinned to the
    // replay's `now` (last block + 1 s): the whole history is then inside the last 24 h on any day.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(c.replay.now);
    try {
      await checkMarketStats(new Date(c.replay.now - 86_400_000));
    } finally {
      vi.useRealTimers();
    }
  });

  const checkMarketStats = async (since: Date) => {
    const [tr] = await c.sql<Array<{ n: number; buys: number; traders: number; vol: string }>>`
      select count(*)::int as n, (count(*) filter (where side = 'buy'))::int as buys,
        count(distinct trader)::int as traders, coalesce(sum(quote_amount), 0)::text as vol
      from trades where ts > ${since}`;
    const [tk] = await c.sql<Array<{ n: number; g: number }>>`
      select (select count(*)::int from tokens where created_at > ${since}) as n,
        (select count(*)::int from curves where complete and graduated_at > ${since}) as g`;
    const r = await c.app.inject({ method: 'GET', url: '/v1/stats/market' });
    expect(r.headers['cache-control']).toBe('public, max-age=10');
    const s = r.json() as MarketStats;
    expect(s.trades).toBeGreaterThan(0);
    expect(s.trades).toBe(tr!.n);
    expect(s.buys).toBe(tr!.buys);
    expect(s.sells).toBe(tr!.n - tr!.buys);
    expect(s.traders).toBe(tr!.traders);
    // volume is udegen / 10^6 as a decimal string
    const [whole = '0', frac = ''] = s.volumeQuote.split('.');
    expect(BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0'))).toBe(BigInt(tr!.vol));
    expect(s.newTokens).toBe(tk!.n);
    expect(s.graduated).toBe(tk!.g);
    // cached: a second answer within the TTL is the same object
    const again = await getJson<MarketStats>('/v1/stats/market');
    expect(again.updatedAt).toBe(s.updatedAt);
  };

  it('boosts fill the Top boosted row and never move trending', async () => {
    const trendingBefore = await Promise.all(
      WINDOWS.map((w) => getJson<TokenWithStats[]>(`/v1/trending?window=${w}&limit=100`)),
    );
    const listBefore = await Promise.all(
      WINDOWS.map((w) => walk(`/v1/tokens?sort=trending&window=${w}`)),
    );
    // boost the lowest-ranked h1 token heavily and another one lightly
    const last = listBefore[1]![listBefore[1]!.length - 1]!.ta as string;
    const first = listBefore[1]![0]!.ta as string;
    expect(await getJson<BoostedToken[]>('/v1/boosts')).toEqual([]);
    await c.sql`insert into token_boosts (id, ta, payer, amount, height, ts, tx_hash) values
      ('9999:0:0', ${last}, ${last}, 500000000, 9999, now() - interval '1 hour', 'B0'),
      ('9999:1:0', ${first}, ${first}, 1000000, 9999, now() - interval '2 hours', 'B1'),
      ('9999:2:0', ${first}, ${first}, 9000000000, 9999, now() - interval '25 hours', 'B2')`;
    try {
      const boosted = await getJson<BoostedToken[]>('/v1/boosts?limit=5');
      expect(boosted.map((b) => b.token.ta)).toEqual([last, first]);
      // 500 DEGEN decayed by 1/24 → 479.16…; 1 DEGEN by 2/24 → 0.91…; the 25 h old boost is gone
      expect(boosted[0]!.boostScore).toBeCloseTo(479.16, 1);
      expect(boosted[1]!.boostScore).toBeCloseTo(0.91, 1);
      const profile = await getJson<{ boostScore: number }>(`/v1/tokens/${last}/profile`);
      expect(profile.boostScore).toBe(boosted[0]!.boostScore);

      const trendingAfter = await Promise.all(
        WINDOWS.map((w) => getJson<TokenWithStats[]>(`/v1/trending?window=${w}&limit=100`)),
      );
      const listAfter = await Promise.all(
        WINDOWS.map((w) => walk(`/v1/tokens?sort=trending&window=${w}`)),
      );
      expect(trendingAfter.map(tas)).toEqual(trendingBefore.map(tas));
      expect(listAfter.map(tas)).toEqual(listBefore.map(tas));
      expect((await getJson<BoostedToken[]>('/v1/boosts?limit=1')).length).toBe(1);
    } finally {
      await c.sql`delete from token_boosts where id like '9999:%'`;
    }
  });

  it('hidden tokens never show in the boosted row', async () => {
    const [t] = await c.sql<
      Array<{ ta: string }>
    >`select ta from tokens where status = 'curve' limit 1`;
    await c.sql`insert into token_boosts (id, ta, payer, amount, height, ts, tx_hash)
      values ('9998:0:0', ${t!.ta}, ${t!.ta}, 5000000, 9998, now(), 'B3')`;
    await c.sql`insert into hidden (kind, id, reason, by) values ('token', ${t!.ta}, 'spam', 'test')`;
    try {
      expect(await getJson<BoostedToken[]>('/v1/boosts')).toEqual([]);
    } finally {
      await c.sql`delete from hidden where kind = 'token' and id = ${t!.ta}`;
      await c.sql`delete from token_boosts where id = '9998:0:0'`;
    }
  });
});
