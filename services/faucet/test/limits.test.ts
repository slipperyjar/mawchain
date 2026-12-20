/**
 * Limits (P09 §4): races are closed by the primary key of faucet.limits — parallel claims of one X
 * account (or one address) give exactly one success. Needs TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '@degen/service-shared';
import {
  LimitHit,
  globalRemaining,
  peekLimits,
  releaseClaim,
  reserveClaim,
  type LimitRules,
} from '../src/limits.ts';
import { addr, freshFaucetDb, hasIntegrationEnv, ONE } from './helpers.ts';

const H = 3_600_000;
const rules: LimitRules = { cooldownMs: 24 * H, ipPerDay: 3, globalPerHour: 1000 };
const T0 = new Date('2026-12-09T12:00:00Z');

describe.skipIf(!hasIntegrationEnv)('faucet limits (Postgres)', () => {
  let sql: Sql;
  beforeAll(async () => {
    sql = await freshFaucetDb();
  });
  beforeEach(async () => {
    await sql`truncate faucet.claims, faucet.limits`;
  });
  afterAll(async () => {
    await sql?.end();
  });

  const claim = async (i: number, over: { x?: string | null; ip?: string } = {}) => ({
    address: await addr(i),
    xUserId: over.x === undefined ? `x${i}` : over.x,
    ip: over.ip ?? `10.0.0.${i % 250}`,
    amount: 1000n * ONE,
    bonus: false,
  });

  const settle = (ps: Array<Promise<unknown>>) =>
    Promise.allSettled(ps).then((r) => ({
      ok: r.filter((x) => x.status === 'fulfilled').length,
      hits: r
        .filter((x): x is PromiseRejectedResult => x.status === 'rejected')
        .map((x) => (x.reason instanceof LimitHit ? x.reason.reason : String(x.reason))),
    }));

  it('25 parallel claims of ONE X account from 25 addresses: exactly one succeeds', async () => {
    const claims = await Promise.all(
      Array.from({ length: 25 }, (_, i) => claim(i, { x: 'same-x', ip: `10.1.0.${i}` })),
    );
    const r = await settle(claims.map((c) => reserveClaim(sql, rules, c, T0)));
    expect(r.ok).toBe(1);
    expect(r.hits).toEqual(Array(24).fill('COOLDOWN'));
    const [n] = await sql<Array<{ n: number }>>`select count(*)::int as n from faucet.claims`;
    expect(n?.n).toBe(1); // refused claims left nothing behind
  });

  it('25 parallel claims of ONE address with 25 X accounts: exactly one succeeds', async () => {
    const a = await claim(7);
    const r = await settle(
      Array.from({ length: 25 }, (_, i) =>
        reserveClaim(sql, rules, { ...a, xUserId: `x-${i}`, ip: `10.2.0.${i}` }, T0),
      ),
    );
    expect(r.ok).toBe(1);
    expect(r.hits.every((h) => h === 'COOLDOWN')).toBe(true);
  });

  it('the cooldown is rolling: refused until exactly 24 h after the claim', async () => {
    const c = await claim(1);
    await reserveClaim(sql, rules, c, T0);
    const early = await reserveClaim(sql, rules, c, new Date(T0.getTime() + 23 * H)).catch(
      (e) => e,
    );
    expect(early).toBeInstanceOf(LimitHit);
    expect(early).toMatchObject({ reason: 'COOLDOWN', retryAt: T0.getTime() + 24 * H });
    const peek = await peekLimits(sql, rules, c, new Date(T0.getTime() + 23 * H));
    expect(peek.nextClaimAt).toBe(T0.getTime() + 24 * H);
    await expect(
      reserveClaim(sql, rules, c, new Date(T0.getTime() + 24 * H + 1)),
    ).resolves.toMatchObject({ status: 'queued' });
  });

  it('a refused claim consumes nothing: a later limit rolls the earlier slots back', async () => {
    // fill the IP (3/day) with other users
    for (let i = 10; i < 13; i++)
      await reserveClaim(sql, rules, await claim(i, { ip: '9.9.9.9' }), T0);
    const c = await claim(20, { ip: '9.9.9.9' });
    await expect(reserveClaim(sql, rules, c, T0)).rejects.toMatchObject({ reason: 'IP_LIMIT' });
    // X and address slots of the refused claim were not kept
    await expect(reserveClaim(sql, rules, { ...c, ip: '8.8.8.8' }, T0)).resolves.toMatchObject({
      status: 'queued',
    });
  });

  it('the global hourly limit counts every claim and reopens after an hour', async () => {
    const tight: LimitRules = { ...rules, globalPerHour: 2 };
    await reserveClaim(sql, tight, await claim(1), T0);
    await reserveClaim(sql, tight, await claim(2), T0);
    expect(await globalRemaining(sql, tight, T0)).toBe(0);
    await expect(reserveClaim(sql, tight, await claim(3), T0)).rejects.toMatchObject({
      reason: 'GLOBAL_LIMIT',
      retryAt: T0.getTime() + H,
    });
    await expect(
      reserveClaim(sql, tight, await claim(3), new Date(T0.getTime() + H)),
    ).resolves.toBeTruthy();
  });

  it('parallel claims against the global limit never overshoot it', async () => {
    const tight: LimitRules = { ...rules, globalPerHour: 5 };
    const claims = await Promise.all(Array.from({ length: 30 }, (_, i) => claim(100 + i)));
    const r = await settle(claims.map((c) => reserveClaim(sql, tight, c, T0)));
    expect(r.ok).toBe(5);
    expect(r.hits.every((h) => h === 'GLOBAL_LIMIT')).toBe(true);
  });

  it('a failed claim gives its X and address back, not the IP or global slots', async () => {
    const c = await claim(5);
    const row = await reserveClaim(sql, rules, c, T0);
    expect(await releaseClaim(sql, row.id)).toBe(2);
    await expect(reserveClaim(sql, rules, c, T0)).resolves.toBeTruthy();
    const [ip] = await sql<Array<{ count: number }>>`
      select count from faucet.limits where kind = 'ip' and key = ${c.ip}`;
    expect(ip?.count).toBe(2);
  });

  it('without X (FAUCET_REQUIRE_X=0) only the address, IP and global slots apply', async () => {
    const c = await claim(9, { x: null });
    await reserveClaim(sql, rules, c, T0);
    const kinds = await sql<Array<{ kind: string }>>`select kind from faucet.limits order by kind`;
    expect(kinds.map((k) => k.kind)).toEqual(['address', 'global', 'ip']);
  });
});
