/**
 * Perf fixture for the P12 DoD ("a 500-token table holds 60 fps with live updates"). LOCALNET ONLY.
 *
 * Seeds N synthetic tokens straight into the local indexer DB (tokens, token_stats,
 * trending_scores) under a dedicated perf creator, then streams `token:{ta}` stats updates through
 * the same Redis publisher the indexer uses, so the browser receives them over the real API hub.
 *
 *   pnpm --filter @degen/screener perf:seed -- --count 500 --rate 200 --seconds 120
 *   pnpm --filter @degen/screener perf:seed -- --clean
 *
 * Env: DATABASE_URL (default local indexer DB), REDIS_URL (default local). Refuses to run unless
 * DEGEN_ENV is unset or `local`. Stats are generated from integers: no float reaches a value.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { getEnv } from '@degen/config';
import { toBech32 } from '@degen/sdk/address';
import { deriveTA } from '@degen/sdk/ta';
import { fromScaled, toScaled } from '@degen/sdk/amount';
import { connect } from '@degen/service-shared/db';
import { connectRedis, publishWs, type WsPublish } from '@degen/service-shared/redis';
import type { TokenStats, Window } from '@degen/types';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? def) : def;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

/** Perf tokens belong to this address only, so `--clean` removes exactly them. */
export const PERF_CREATOR = toBech32(
  sha256(new TextEncoder().encode('degen:perf:p12')).slice(0, 20),
);
const WINDOWS: Window[] = ['m5', 'h1', 'h6', 'h24'];

/** mulberry32: deterministic test data. */
function rng(seed: number) {
  let a = seed >>> 0;
  return (max: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) % max) >>> 0;
  };
}

const dec = (int: number, frac: number, digits: number) =>
  fromScaled(BigInt(int) * 10n ** BigInt(digits) + BigInt(frac), digits);

export function perfTa(i: number): string {
  return deriveTA(PERF_CREATOR, i.toString(16).padStart(64, '0'));
}

function makeStats(i: number, ta: string, now: number): { stats: TokenStats; status: string } {
  const r = rng(i + 1);
  const curve = r(3) !== 0;
  const price = dec(0, 1 + r(9_000_000), 12);
  const supply = 1_000_000_000n;
  const mcap = fromScaled(toScaled(price, 18) * supply, 18);
  const win = <V>(f: (w: Window, k: number) => V) =>
    Object.fromEntries(WINDOWS.map((w, k) => [w, f(w, k)])) as Record<Window, V>;
  const txns = win((_w, k) => ({ buys: r(40 * (k + 1)), sells: r(30 * (k + 1)) }));
  const volume = win((_w, k) => dec(r(5_000 * (k + 1)), r(1_000_000), 6));
  const stats: TokenStats = {
    ta,
    priceQuote: price,
    priceUsdSim: null,
    mcapQuote: mcap,
    liquidityQuote: dec(r(40_000), r(1_000_000), 6),
    holders: 1 + r(2_000),
    change: win(() => `${r(2) ? '' : '-'}${dec(r(150), r(10_000), 4)}`),
    volumeQuote: volume,
    volumeBuyQuote: win((w) => fromScaled((toScaled(volume[w], 18) * BigInt(r(101))) / 100n, 18)),
    txns,
    makers: win((w) => Math.min(txns[w].buys + txns[w].sells, 1 + r(300))),
    buyers: win((w) => r(1 + txns[w].buys)),
    sellers: win((w) => r(1 + txns[w].sells)),
    curve: curve
      ? {
          progressBps: r(10_000),
          vQuote: '30000000000',
          vToken: '1073000000000000',
          rQuote: String(r(80_000) * 1_000_000),
          rToken: '793100000000000',
          complete: false,
          graduatedPoolId: null,
          graduatedAt: null,
          creatorFeesAccrued: '0',
        }
      : null,
    topPoolId: null,
    risk: {
      creatorPct: dec(r(30), r(100), 2),
      top10Pct: dec(10 + r(60), r(100), 2),
      snipers: r(12),
      snipersPct: dec(r(20), r(100), 2),
      bundlePct: dec(r(15), r(100), 2),
      insidersPct: dec(r(25), r(100), 2),
      creatorSold: r(4) === 0,
    },
    athPriceQuote: price,
    updatedAt: now,
  };
  return { stats, status: curve ? 'curve' : 'graduated' };
}

/** Next live snapshot: a few trades and a small price move (integer basis points). */
function tick(s: TokenStats, r: (n: number) => number, now: number): TokenStats {
  const buys = r(3);
  const sells = r(2);
  const bps = BigInt(10_000 + r(401) - 200);
  const price = fromScaled((toScaled(s.priceQuote, 18) * bps) / 10_000n, 18);
  const txns = Object.fromEntries(
    WINDOWS.map((w) => [w, { buys: s.txns[w].buys + buys, sells: s.txns[w].sells + sells }]),
  ) as TokenStats['txns'];
  return {
    ...s,
    priceQuote: price,
    mcapQuote: fromScaled(toScaled(price, 18) * 1_000_000_000n, 18),
    txns,
    updatedAt: now,
  };
}

async function main(): Promise<void> {
  const env = getEnv();
  if (env !== 'local')
    throw new Error(`perf-seed writes synthetic rows: local only (DEGEN_ENV=${env})`);
  const sql = connect(
    process.env.DATABASE_URL ?? 'postgres://degen:degen@127.0.0.1:5432/degen_indexer',
  );
  const redis = connectRedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0', 'perf-seed');
  try {
    if (flag('clean')) {
      const tas = await sql<
        Array<{ ta: string }>
      >`select ta from tokens where creator = ${PERF_CREATOR}`;
      const list = tas.map((t) => t.ta);
      await sql`delete from trending_scores where ta = any(${list}::text[])`;
      await sql`delete from token_stats where ta = any(${list}::text[])`;
      await sql`delete from tokens where ta = any(${list}::text[])`;
      console.log(`removed ${list.length} perf tokens`);
      return;
    }
    const count = Number(arg('count', '500'));
    const rate = Number(arg('rate', '200'));
    const seconds = Number(arg('seconds', '120'));
    const now = Date.now();
    const rows = Array.from({ length: count }, (_, i) => {
      const ta = perfTa(i);
      const { stats, status } = makeStats(i, ta, now);
      return { i, ta, stats, status };
    });
    for (const x of rows) {
      const created = new Date(now - (x.i % 1440) * 60_000 - 60_000);
      await sql`
        insert into tokens (ta, denom, symbol, name, decimals, socials, creator, origin, total_supply, created_height, created_at, status, last_price)
        values (${x.ta}, ${`t/${x.ta}`}, ${`PERF${x.i}`}, ${`Perf token ${x.i}`}, 6,
          ${JSON.stringify(x.i % 3 === 0 ? { x: 'https://x.com/degen' } : {})}::text::jsonb,
          ${PERF_CREATOR}, 'launchpad', '1000000000000000', 1, ${created}, ${x.status}, ${x.stats.priceQuote})
        on conflict (ta) do nothing`;
      await sql`
        insert into token_stats (ta, data, price, mcap, liquidity, volume_h24, change_h1, change_h24, holders)
        values (${x.ta}, ${JSON.stringify(x.stats)}::text::jsonb, ${x.stats.priceQuote}, ${x.stats.mcapQuote},
          ${x.stats.liquidityQuote}, ${x.stats.volumeQuote.h24}, ${x.stats.change.h1}, ${x.stats.change.h24}, ${x.stats.holders})
        on conflict (ta) do update set data = excluded.data, price = excluded.price, mcap = excluded.mcap, updated_at = now()`;
      for (const [k, w] of WINDOWS.entries())
        await sql`
          insert into trending_scores (ta, win, score) values (${x.ta}, ${w}, ${(count - x.i) / (k + 1)})
          on conflict (ta, win) do update set score = excluded.score`;
    }
    console.log(
      `seeded ${count} perf tokens (creator ${PERF_CREATOR}); streaming ${rate} updates/s for ${seconds}s`,
    );
    const live = new Map(rows.map((x) => [x.ta, x.stats]));
    const r = rng(42);
    const perTick = Math.max(1, Math.round(rate / 10));
    const until = Date.now() + seconds * 1000;
    let sent = 0;
    while (Date.now() < until) {
      const t = Date.now();
      const batch: WsPublish[] = [];
      for (let k = 0; k < perTick; k++) {
        const x = rows[r(rows.length)];
        if (!x) continue;
        const next = tick(live.get(x.ta) as TokenStats, r, t);
        live.set(x.ta, next);
        batch.push({ ch: `token:${x.ta}`, data: next });
      }
      sent += await publishWs(redis, batch, t);
      await new Promise((res) => setTimeout(res, Math.max(0, 100 - (Date.now() - t))));
    }
    console.log(`sent ${sent} updates`);
  } finally {
    await sql.end();
    redis.disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
