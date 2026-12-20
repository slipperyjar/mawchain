/**
 * The SQL functions (0002_functions.sql) against a real Postgres: idempotent credits, referrals,
 * daily streaks, timers, the leaderboard and the lockdown of the public API roles.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addr, freshDb, hasDb, type Sql } from './db.ts';

const A = addr(1);
const B = addr(2);
const C = addr(3);

describe.skipIf(!hasDb)('quests SQL (P17 §2, §6)', () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = await freshDb();
  });
  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await sql`truncate ledger, balances, referrals, daily, quest_progress, link_claims, badge_claims,
              rate_limits, admin_log, profiles cascade`;
    await sql`update seasons set active = true, starts_at = now() - interval '1 day',
              ends_at = now() + interval '30 days' where id = 's1'`;
    await sql`delete from app_config where key in ('ref_required_onchain')`;
  });

  const join = async (
    address: string,
    xId: string,
    ref: string | null = null,
    ageDays = 400,
    followers = 50,
  ) => {
    const [r] = await sql<Array<{ o_result: string; o_code: string; o_referrer: string | null }>>`
      select * from ensure_profile(${address}, ${xId}, ${`h${xId}`},
        now() - make_interval(days => ${ageDays}), ${followers}, ${ref})`;
    return r!;
  };
  const points = async (address: string) => {
    const [r] = await sql<Array<{ points: string }>>`
      select coalesce((select points from balances where season_id = 's1' and address = ${address}), 0) as points`;
    return Number(r!.points);
  };
  const complete = async (address: string, quest: string, seen: number | null = null) => {
    const [r] = await sql<Array<{ o_result: string; o_credited: number; o_count: number }>>`
      select * from complete_quest(${address}, ${quest}, '[]'::jsonb, ${seen})`;
    return r!;
  };

  it('migrations are idempotent and seed the Season 1 catalog', async () => {
    const [q] = await sql<
      Array<{ n: number }>
    >`select count(*)::int as n from quests where season_id = 's1'`;
    expect(q!.n).toBe(21);
    const [b] = await sql<Array<{ n: number }>>`select count(*)::int as n from badges`;
    expect(b!.n).toBe(4);
  });

  it('a double claim credits once: one ledger row, one balance', async () => {
    await join(A, '1');
    expect((await complete(A, 's1-deploy-coin')).o_result).toBe('credited');
    expect((await complete(A, 's1-deploy-coin')).o_result).toBe('already');
    const rows = await sql`select * from ledger where address = ${A}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!['idempotency_key']).toBe(`quest:${A}:s1-deploy-coin`);
    expect(await points(A)).toBe(200);
  });

  it('parallel completions of one quest credit exactly once', async () => {
    await join(A, '1');
    const results = await Promise.all(
      Array.from({ length: 8 }, () => complete(A, 's1-swap-volume')),
    );
    expect(results.filter((r) => r.o_result === 'credited')).toHaveLength(1);
    expect(await points(A)).toBe(250);
  });

  it('credit() ignores a reused idempotency key', async () => {
    await join(A, '1');
    const [x] = await sql`select credit(${A}, 's1', 10, 'test', 'k:1') as ok`;
    const [y] = await sql`select credit(${A}, 's1', 10, 'test', 'k:1') as ok`;
    expect([x!['ok'], y!['ok']]).toEqual([true, false]);
    expect(await points(A)).toBe(10);
  });

  it('a stale verify (count changed meanwhile) does not credit a repeatable quest twice', async () => {
    await join(A, '1');
    await sql`update quests set repeatable = true where id = 's1-nft-mint'`;
    try {
      expect((await complete(A, 's1-nft-mint', 0)).o_result).toBe('credited');
      expect((await complete(A, 's1-nft-mint', 0)).o_result).toBe('already');
      expect((await complete(A, 's1-nft-mint', 1)).o_result).toBe('credited');
      const keys = await sql`select idempotency_key from ledger where address = ${A} order by id`;
      expect(keys.map((k) => k['idempotency_key'])).toEqual([
        `quest:${A}:s1-nft-mint:1`,
        `quest:${A}:s1-nft-mint:2`,
      ]);
    } finally {
      await sql`update quests set repeatable = false where id = 's1-nft-mint'`;
    }
  });

  it('timer quests need an open and the wait, measured by the database clock', async () => {
    await join(A, '1');
    expect((await complete(A, 's1-follow-x')).o_result).toBe('not_opened');
    await sql`select open_quest(${A}, 's1-follow-x')`;
    const early = await complete(A, 's1-follow-x');
    expect(early.o_result).toBe('wait');
    // a second open keeps the first timer
    const [first] =
      await sql`select opened_at from quest_progress where address = ${A} and quest_id = 's1-follow-x'`;
    await sql`select open_quest(${A}, 's1-follow-x')`;
    const [second] =
      await sql`select opened_at from quest_progress where address = ${A} and quest_id = 's1-follow-x'`;
    expect(second!['opened_at']).toEqual(first!['opened_at']);
    await sql`update quest_progress set opened_at = now() - interval '21 seconds'
               where address = ${A} and quest_id = 's1-follow-x'`;
    expect((await complete(A, 's1-follow-x')).o_result).toBe('credited');
  });

  it('inactive quests, seasons and missing profiles do not credit', async () => {
    expect((await complete(A, 's1-deploy-coin')).o_result).toBe('no_profile');
    await join(A, '1');
    expect((await complete(A, 's1-repost-launch')).o_result).toBe('inactive');
    expect((await complete(A, 's1-daily')).o_result).toBe('inactive');
    await sql`update seasons set ends_at = now() - interval '1 second', starts_at = now() - interval '2 days' where id = 's1'`;
    expect((await complete(A, 's1-deploy-coin')).o_result).toBe('inactive');
    expect(await points(A)).toBe(0);
  });

  it('self-referral is impossible: the code of the same address is ignored and the table refuses it', async () => {
    const a = await join(A, '1');
    // A rejoins with its own code: nothing changes
    const again = await join(A, '1', a.o_code);
    expect(again.o_result).toBe('exists');
    expect(again.o_referrer).toBeNull();
    await expect(
      sql`insert into referrals (referrer, referred) values (${A}, ${A})`,
    ).rejects.toThrow(/check/i);
  });

  it('the referrer is bound once, at creation; an X account joins once', async () => {
    const a = await join(A, '1');
    const c = await join(C, '3');
    const b = await join(B, '2', a.o_code);
    expect(b).toMatchObject({ o_result: 'created', o_referrer: A });
    const later = await join(B, '2', c.o_code);
    expect(later).toMatchObject({ o_result: 'exists', o_referrer: A });
    expect((await join(addr(9), '2')).o_result).toBe('x_taken');
    const refs = await sql`select referrer, referred, status from referrals`;
    expect(refs).toEqual([{ referrer: A, referred: B, status: 'pending' }]);
  });

  it('a referral qualifies after 5 on-chain quests and credits the inviter once', async () => {
    const a = await join(A, '1');
    await join(B, '2', a.o_code);
    const onchain = ['s1-deploy-coin', 's1-curve-buys', 's1-swap-volume', 's1-add-liquidity'];
    for (const q of onchain) await complete(B, q);
    // a social quest does not count towards qualification
    await sql`select open_quest(${B}, 's1-join-telegram')`;
    await sql`update quest_progress set opened_at = now() - interval '1 minute' where address = ${B}`;
    await complete(B, 's1-join-telegram');
    let [r] = await sql`select status from referrals where referred = ${B}`;
    expect(r!['status']).toBe('pending');
    expect(await points(A)).toBe(0);
    await complete(B, 's1-nft-mint');
    [r] = await sql`select status, qualified_at from referrals where referred = ${B}`;
    expect(r!['status']).toBe('qualified');
    expect(await points(A)).toBe(300);
    // idempotent: another on-chain completion does not pay again
    await complete(B, 's1-nft-trade');
    expect(await points(A)).toBe(300);
    const [ledger] =
      await sql`select count(*)::int as n from ledger where idempotency_key = ${`ref:${B}`}`;
    expect(ledger!['n']).toBe(1);
    const [invite] =
      await sql`select count from quest_progress where address = ${A} and quest_id = 's1-invite'`;
    expect(invite!['count']).toBe(1);
  });

  it('a young or unfollowed X account does not qualify a referral; a held invitee neither', async () => {
    const a = await join(A, '1');
    await join(B, '2', a.o_code, 5, 50);
    await join(C, '3', a.o_code, 400, 3);
    await sql`insert into app_config (key, value) values ('ref_required_onchain', '1')
              on conflict (key) do update set value = excluded.value`;
    await complete(B, 's1-deploy-coin');
    await complete(C, 's1-deploy-coin');
    const [b] = await sql`select qualify_referral(${B}) as r`;
    const [c] = await sql`select qualify_referral(${C}) as r`;
    expect([b!['r'], c!['r']]).toEqual(['x_too_new', 'x_few_followers']);
    const d = addr(4);
    await join(d, '4', a.o_code);
    await sql`select flag_profile(${d}, '{"funder":"x","funded":99}'::jsonb)`;
    await complete(d, 's1-deploy-coin');
    const [held] = await sql`select qualify_referral(${d}) as r`;
    expect(held!['r']).toBe('review');
    await sql`select admin_review('test', ${d}, 'ok')`;
    const [st] = await sql`select status from referrals where referred = ${d}`;
    expect(st!['status']).toBe('qualified');
    expect(await points(A)).toBe(300);
  });

  it('daily check-in: once per day, streak ×1.1 per day up to ×2, rounded down', async () => {
    await join(A, '1');
    const check = async () => {
      const [r] = await sql<Array<{ o_result: string; o_streak: number; o_credited: number }>>`
        select * from daily_checkin(${A})`;
      return r!;
    };
    expect(await check()).toMatchObject({ o_result: 'credited', o_streak: 1, o_credited: 20 });
    expect(await check()).toMatchObject({ o_result: 'already', o_streak: 1, o_credited: 0 });
    // yesterday had a 3-day streak: today is day 4 → 20 × 1.3 = 26
    await sql`delete from daily where address = ${A}`;
    await sql`delete from ledger where address = ${A}`;
    await sql`insert into daily (address, day, streak)
              values (${A}, (now() at time zone 'utc')::date - 1, 3)`;
    expect(await check()).toMatchObject({ o_result: 'credited', o_streak: 4, o_credited: 26 });
    // a 30-day streak is capped at ×2
    await sql`delete from daily where address = ${A}`;
    await sql`insert into daily (address, day, streak)
              values (${A}, (now() at time zone 'utc')::date - 1, 29)`;
    expect(await check()).toMatchObject({ o_streak: 30, o_credited: 40 });
    // odd base: 15 × 1.1 = 16.5 → 16 (rounding favors the protocol)
    await sql`update quests set reward = 15 where id = 's1-daily'`;
    await sql`delete from daily where address = ${A}`;
    await sql`insert into daily (address, day, streak) values (${A}, (now() at time zone 'utc')::date - 1, 1)`;
    try {
      expect(await check()).toMatchObject({ o_streak: 2, o_credited: 16 });
    } finally {
      await sql`update quests set reward = 20 where id = 's1-daily'`;
    }
    // a gap resets the streak
    await sql`delete from daily where address = ${A}`;
    await sql`insert into daily (address, day, streak) values (${A}, (now() at time zone 'utc')::date - 2, 9)`;
    expect(await check()).toMatchObject({ o_streak: 1, o_credited: 20 });
  });

  it('leaderboard: points desc, ties to whoever got there first, held addresses off after recalc', async () => {
    await join(A, '1');
    await join(B, '2');
    await join(C, '3');
    await complete(B, 's1-deploy-coin'); // 200
    await new Promise((r) => setTimeout(r, 10));
    await complete(A, 's1-deploy-coin'); // 200, later
    await complete(C, 's1-bridge-in'); // 300
    const top = await sql`select * from leaderboard('s1', 10)`;
    expect(top.map((r) => [Number(r['o_rank']), r['o_address'], Number(r['o_points'])])).toEqual([
      [1, C, 300],
      [2, B, 200],
      [3, A, 200],
    ]);
    const [mine] = await sql`select * from my_rank(${A}, 's1')`;
    expect(Number(mine!['o_rank'])).toBe(3);
    await sql`select flag_profile(${C}, '{"funder":"f","funded":50}'::jsonb)`;
    const [rc] = await sql`select * from admin_recalc('test', 's1')`;
    expect(rc).toMatchObject({ o_rows: 3, o_off_board: 1 });
    const after = await sql`select o_address from leaderboard('s1', 10)`;
    expect(after.map((r) => r['o_address'])).toEqual([B, A]);
    const [held] = await sql`select * from my_rank(${C}, 's1')`;
    expect(held!['o_rank']).toBeNull();
    await sql`select admin_review('test', ${C}, 'ok')`;
    await sql`select * from admin_recalc('test', 's1')`;
    const back = await sql`select o_address from leaderboard('s1', 10)`;
    expect(back[0]!['o_address']).toBe(C);
    const log = await sql`select action from admin_log order by id`;
    expect(log.map((l) => l['action'])).toEqual(['recalc', 'review', 'recalc']);
  });

  it('recalc rebuilds balances from the ledger', async () => {
    await join(A, '1');
    await complete(A, 's1-deploy-coin');
    await sql`update balances set points = 999999 where address = ${A}`;
    await sql`select * from admin_recalc('test', 's1')`;
    expect(await points(A)).toBe(200);
  });

  it('link claims: one post, one address', async () => {
    await join(A, '1');
    await join(B, '2');
    const claim = async (a: string) => {
      const [r] = await sql`select claim_link(${a}, 's1-quote-ref', '123456') as ok`;
      return r!['ok'];
    };
    expect(await claim(A)).toBe(true);
    expect(await claim(A)).toBe(true);
    expect(await claim(B)).toBe(false);
  });

  it('take_rate allows `limit` calls per window', async () => {
    const results: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      const [r] = await sql`select take_rate('t:key', 3, 60) as ok`;
      results.push(r!['ok'] as boolean);
    }
    expect(results).toEqual([true, true, true, false]);
  });

  it('badge claims are one row per (address, badge); a failed claim can be queued again', async () => {
    await join(A, '1');
    const first = await sql`select * from claim_badge(${A}, 's1-recruit')`;
    const again = await sql`select * from claim_badge(${A}, 's1-recruit')`;
    expect(first[0]!['status']).toBe('queued');
    expect(again).toHaveLength(1);
    await sql`update badge_claims set status = 'failed', attempts = 3 where address = ${A}`;
    const retry = await sql`select * from claim_badge(${A}, 's1-recruit')`;
    expect(retry[0]).toMatchObject({ status: 'queued', attempts: 0 });
    const [n] = await sql`select count(*)::int as n from badge_claims`;
    expect(n!['n']).toBe(1);
  });

  it('anon and authenticated get nothing: RLS on, no table or function privileges', async () => {
    const tables = await sql<Array<{ relname: string; relrowsecurity: boolean }>>`
      select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`;
    expect(tables.length).toBeGreaterThanOrEqual(16);
    for (const t of tables) {
      expect(t.relrowsecurity, t.relname).toBe(true);
      for (const role of ['anon', 'authenticated']) {
        const [p] =
          await sql`select has_table_privilege(${role}, ${`public.${t.relname}`}, 'select, insert, update, delete') as ok`;
        expect(p!['ok'], `${role} on ${t.relname}`).toBe(false);
      }
    }
    const fns = await sql<Array<{ sig: string }>>`
      select p.oid::regprocedure::text as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'`;
    expect(fns.length).toBeGreaterThanOrEqual(20);
    for (const f of fns) {
      for (const role of ['anon', 'authenticated']) {
        const [p] = await sql`select has_function_privilege(${role}, ${f.sig}, 'execute') as ok`;
        expect(p!['ok'], `${role} executes ${f.sig}`).toBe(false);
      }
    }
    const definers = await sql<
      Array<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>
    >`
      select p.proname, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef`;
    for (const f of definers) expect(f.proconfig, f.proname).toContain('search_path=public');
  });
});
