/**
 * Batch sender (P09 §2) against the suite database and an in-memory chain: one MultiSend per ≤50
 * claims, split + isolate a poison recipient, confirm from tx lookups, dry faucet, unknown
 * broadcast outcome, single signer lock.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TxError } from '@degen/sdk';
import type { Sql } from '@degen/service-shared';
import type { ClaimRow } from '../src/db.ts';
import { reserveClaim, type LimitRules } from '../src/limits.ts';
import { createFaucetMetrics } from '../src/metrics.ts';
import { Sender, UNKNOWN_TX_GRACE_MS, newState } from '../src/sender.ts';
import { FakeChain, addr, freshFaucetDb, hasIntegrationEnv, log, ONE } from './helpers.ts';

const rules: LimitRules = { cooldownMs: 86_400_000, ipPerDay: 1000, globalPerHour: 100_000 };
const env = {
  batchSize: 50,
  batchIntervalMs: 3000,
  paused: false,
  amount: 1000n * ONE,
  bonusMultiplier: 2,
  lowBalance: 100_000n * ONE,
};

describe.skipIf(!hasIntegrationEnv)('faucet sender', () => {
  let sql: Sql;
  let chain: FakeChain;
  let now = Date.now();
  const senders: Sender[] = [];
  const stops: Array<() => void> = [];

  const sender = () => {
    const s = new Sender({
      sql,
      chain,
      env,
      metrics: createFaucetMetrics(),
      log,
      state: newState(),
      now: () => now,
    });
    senders.push(s);
    return s;
  };

  const queue = async (n: number, from = 0) => {
    for (let i = from; i < from + n; i++)
      await reserveClaim(sql, rules, {
        address: await addr(i),
        xUserId: `x${i}`,
        ip: '10.0.0.1',
        amount: 1000n * ONE,
        bonus: false,
      });
  };
  const rows = () => sql<ClaimRow[]>`select * from faucet.claims order by created_at, address`;
  const statuses = async () => {
    const out: Record<string, number> = {};
    for (const r of await rows()) out[r.status] = (out[r.status] ?? 0) + 1;
    return out;
  };

  beforeAll(async () => {
    sql = await freshFaucetDb();
  });
  beforeEach(async () => {
    await sql`truncate faucet.claims, faucet.limits`;
    chain = new FakeChain();
    now = Date.now();
    stops.splice(0).forEach((s) => s());
    await Promise.all(senders.splice(0).map((s) => s.release()));
  });
  afterAll(async () => {
    stops.forEach((s) => s());
    await Promise.all(senders.map((s) => s.release()));
    await sql?.end();
  });

  it('sends 60 claims as one MultiSend of 50 and one of 10, then confirms them', async () => {
    await queue(60);
    const s2 = sender();
    await s2.tick();
    expect(chain.batches.map((b) => b.length)).toEqual([50]);
    await s2.tick();
    expect(chain.batches.map((b) => b.length)).toEqual([50, 10]);
    expect(await statuses()).toEqual({ sent: 60 });
    // every output is 1000 DEGEN to its own address
    expect(new Set(chain.batches.flat().map((o) => o.address)).size).toBe(60);
    expect(chain.batches.flat().every((o) => o.amount === 1000n * ONE)).toBe(true);
    for (const r of await rows()) chain.land(r.tx_hash!, 0, 77);
    await s2.tick();
    const done = await rows();
    expect(done.every((r) => r.status === 'confirmed' && r.height === 77)).toBe(true);
  });

  it('a batch rejected by CheckTx is split; the poison recipient fails alone and gets its slots back', async () => {
    await queue(4);
    const poison = await addr(2);
    chain.behavior = (outs) =>
      outs.some((o) => o.address === poison)
        ? new TxError({ codespace: 'sdk', code: 4, rawLog: 'blocked address', txHash: null })
        : null;
    const s = sender();
    await s.tick(); // batch of 4 rejected → 4 solo; then up to 5 solos: 3 ok, poison rejected (solo → failed)
    const r = await rows();
    const bad = r.find((x) => x.address === poison)!;
    expect(bad.status).toBe('failed');
    expect(bad.error).toMatch(/refused the transfer/);
    expect(r.filter((x) => x.status === 'sent')).toHaveLength(3);
    expect(chain.batches.map((b) => b.length)).toEqual([1, 1, 1]);
    // the X account and the address may claim again; the IP and global counters stay
    const left = await sql`select kind from faucet.limits where key in (${poison}, 'x2')`;
    expect(left).toHaveLength(0);
  });

  it('a batch failing in DeliverTx is retried claim by claim', async () => {
    await queue(3);
    const s = sender();
    await s.tick();
    const [first] = await rows();
    chain.land(first!.tx_hash!, 11); // out of gas, whole batch failed on chain
    await s.tick(); // confirm → split to solos, then send solos
    expect(chain.batches.map((b) => b.length)).toEqual([3, 1, 1, 1]);
    expect(await statuses()).toEqual({ sent: 3 });
  });

  it('a dry faucet keeps claims queued without spending attempts', async () => {
    chain.bal = 500n * ONE;
    await queue(2);
    const s = sender();
    await s.tick();
    expect(chain.batches).toHaveLength(0);
    const r = await rows();
    expect(r.every((x) => x.status === 'queued' && x.attempts === 0)).toBe(true);
    chain.bal = 10_000n * ONE;
    now += 11_000; // balance cache expires
    await s.tick();
    expect(await statuses()).toEqual({ sent: 2 });
  });

  it('an unknown broadcast outcome waits for the chain, then confirms', async () => {
    await queue(2);
    chain.behavior = () => new Error('socket hang up');
    const s = sender();
    await s.tick();
    let r = await rows();
    expect(r.every((x) => x.status === 'sending' && x.tx_hash !== null)).toBe(true);
    chain.behavior = null;
    chain.land(r[0]!.tx_hash!, 0, 5);
    await s.tick();
    r = await rows();
    expect(r.every((x) => x.status === 'confirmed' && x.height === 5)).toBe(true);
    expect(chain.batches).toHaveLength(0); // nothing was sent twice
  });

  it('an unknown outcome that never lands is re-queued after the grace period', async () => {
    await queue(1);
    chain.behavior = () => new Error('timeout');
    const s = sender();
    await s.tick();
    chain.behavior = null;
    now += UNKNOWN_TX_GRACE_MS + 1000;
    await sql`update faucet.claims set sent_at = now() - interval '1 hour'`;
    await s.tick();
    expect(await statuses()).toEqual({ sent: 1 });
    expect(chain.batches).toHaveLength(1);
  });

  it('only one sender holds the signer lock', async () => {
    const a = sender();
    const b = sender();
    expect(await a.acquire()).toBe(true);
    expect(await b.acquire()).toBe(false);
    await a.release();
    expect(await b.acquire()).toBe(true);
    // start() → stop() also gives the lock back
    const stop = b.start();
    stop();
    await new Promise((r) => setTimeout(r, 100));
    expect(await a.acquire()).toBe(true);
  });

  it('marks the balance low below FAUCET_LOW_BALANCE', async () => {
    const metrics = createFaucetMetrics();
    chain.bal = 99_999n * ONE;
    const s = new Sender({ sql, chain, env, metrics, log, state: newState(), now: () => now });
    await s.refreshBalance(true);
    expect((await metrics.balanceLow.get()).values[0]?.value).toBe(1);
    chain.bal = 100_000n * ONE;
    await s.refreshBalance(true);
    expect((await metrics.balanceLow.get()).values[0]?.value).toBe(0);
  });
});
