/**
 * The `/api/*` router (what the Netlify Function runs) end to end against a real Postgres, with a
 * fake Indexer internal API and a fake badge minter: CSRF, the session cookie, every check type,
 * the server timer, anti-sybil, rate limits, badges.
 */
import { BRAND } from '@degen/config';
import { originChecker } from '@degen/service-shared/origin';
import { signSession } from '@degen/service-shared/session-cookie';
import type {
  BadgeView,
  DailyResult,
  Leaderboard,
  QuestsMe,
  QuestsState,
  QuestVerifyResult,
  QuestView,
  Referrals,
} from '@degen/types';
import { TxError } from '@degen/sdk/errors';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { QuestsEnv } from '../netlify/lib/env.ts';
import type { AddressMeta, Indexer, QuestCheck } from '../netlify/lib/indexer.ts';
import type { MintBatch, Minter } from '../netlify/lib/minter.ts';
import { handle, type RouterDeps } from '../netlify/lib/router.ts';
import { addr, freshDb, hasDb, type Sql } from './db.ts';

const SECRET = 's'.repeat(40);
const ORIGIN = 'http://localhost:3010';
const A = addr(11);
const B = addr(12);
const FUNDER = addr(13);
const FAUCET = addr(14);
const YEAR = 365 * 86_400_000;

function meta(over: Partial<AddressMeta> = {}): AddressMeta {
  return {
    firstSeen: Date.now() - 1000,
    firstFunder: FAUCET,
    txCount: 1,
    volumeQuote: '0',
    xLinked: true,
    x: { id: 'x-a', handle: 'alice_x', createdAt: Date.now() - YEAR, followers: 120 },
    fundedCount: 0,
    ...over,
  };
}

class FakeIndexer implements Indexer {
  metas = new Map<string, AddressMeta>();
  checks = new Map<string, QuestCheck>();
  /** Signatures the API signed out; `down` makes the session check fail. */
  revokedSigs = new Set<string>();
  down = false;
  async revoked(sig: string) {
    if (this.down) throw new Error('indexer down');
    return this.revokedSigs.has(sig);
  }
  calls: Array<{ address: string; quest: string; params: Record<string, unknown> }> = [];
  async meta(address: string) {
    return this.metas.get(address) ?? meta({ x: null, xLinked: false, firstFunder: null });
  }
  async check(address: string, quest: string, params: Record<string, unknown>) {
    this.calls.push({ address, quest, params });
    return (
      this.checks.get(`${address}:${quest}`) ?? {
        done: false,
        progress: 0,
        target: 1,
        evidence: [],
      }
    );
  }
}

class FakeMinter implements Minter {
  readonly address = addr(15);
  minted: MintBatch[][] = [];
  refuse: string | null = null;
  async mint(batches: MintBatch[], onHash: (h: string) => void) {
    const hash = `HASH${this.minted.length}`.padEnd(64, '0');
    onHash(hash);
    if (this.refuse && batches.some((b) => b.recipients.includes(this.refuse!)))
      throw new TxError({
        codespace: 'nftlaunch',
        code: 17,
        rawLog: 'invalid address',
        txHash: hash,
      });
    this.minted.push(batches);
    return { txHash: hash };
  }
  async txCode() {
    return 0;
  }
}

describe.skipIf(!hasDb)('quests functions (P17 §6)', () => {
  let sql: Sql;
  let indexer: FakeIndexer;
  let minter: FakeMinter;
  let d: RouterDeps;

  const env: QuestsEnv = {
    env: 'local',
    dbUrl: 'postgres://test',
    sessionSecret: SECRET,
    indexerUrl: 'http://indexer.test',
    internalToken: 't'.repeat(30),
    minterMnemonic: 'test mnemonic',
    rpcUrl: undefined,
    restUrl: undefined,
    allowedOrigins: [],
  };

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
    await sql`update badges set collection = null`;
    await sql`update minter_lease set holder = null, until = 'epoch'`;
    await sql`delete from app_config where key in ('rate_address_per_min', 'faucet_addresses', 'sybil_funder_allowlist')`;
    indexer = new FakeIndexer();
    minter = new FakeMinter();
    d = {
      env,
      sql,
      indexer,
      now: Date.now,
      log: () => undefined,
      isAllowedOrigin: originChecker({ env: 'local', allowedOrigins: [] }),
      minter: () => minter,
    };
  });

  const cookieOf = (address: string, secret = SECRET, exp = Date.now() + 3_600_000) =>
    `degen_session=${signSession({ addr: address, exp }, secret)}`;

  async function call<T = unknown>(
    method: 'GET' | 'POST',
    path: string,
    opts: {
      as?: string | null;
      cookie?: string;
      origin?: string | null;
      body?: unknown;
      type?: string;
      ip?: string;
    } = {},
  ): Promise<{
    status: number;
    body: T & { error?: { reason: string; retryAt: number | null } };
    headers: Headers;
  }> {
    const headers: Record<string, string> = {};
    const cookie = opts.cookie ?? (opts.as ? cookieOf(opts.as) : undefined);
    if (cookie) headers['cookie'] = cookie;
    if (method === 'POST') {
      if (opts.origin !== null) headers['origin'] = opts.origin ?? ORIGIN;
      headers['content-type'] = opts.type ?? 'application/json';
    }
    const res = await handle(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(opts.body ?? {}) : undefined,
      }),
      { ip: opts.ip ?? '203.0.113.7' },
      d,
    );
    return { status: res.status, body: (await res.json()) as never, headers: res.headers };
  }

  const joinAs = async (address: string, x = 'x-a', handle = 'alice_x', ref?: string) => {
    indexer.metas.set(
      address,
      meta({ x: { id: x, handle, createdAt: Date.now() - YEAR, followers: 120 } }),
    );
    const r = await call<QuestsMe>('POST', '/api/profile', {
      as: address,
      body: ref ? { ref } : {},
    });
    expect(r.status).toBe(200);
    return r.body;
  };

  // ---------------------------------------------------------------- HTTP rules

  it('every answer is no-store JSON; unknown paths are 404', async () => {
    const r = await call('GET', '/api/nope');
    expect(r.status).toBe(404);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('content-type')).toMatch(/^application\/json/);
  });

  it('CSRF: unsafe requests need an allowed Origin and a JSON body', async () => {
    expect((await call('POST', '/api/daily', { as: A, origin: null })).status).toBe(403);
    expect(
      (await call('POST', '/api/daily', { as: A, origin: 'https://evil.example' })).status,
    ).toBe(403);
    expect((await call('POST', '/api/daily', { as: A, type: 'text/plain' })).status).toBe(415);
    // GETs need neither
    expect((await call('GET', '/api/state', { as: A })).status).toBe(200);
  });

  it('a forged, tampered or expired session cookie is no session', async () => {
    const forged = cookieOf(A, 'x'.repeat(40));
    const good = cookieOf(A);
    const [payload, sig] = good.slice('degen_session='.length).split('.');
    const otherPayload = Buffer.from(JSON.stringify({ addr: B, exp: Date.now() + 1e6 })).toString(
      'base64url',
    );
    const tampered = `degen_session=${otherPayload}.${sig}`;
    const expired = cookieOf(A, SECRET, Date.now() - 1);
    for (const cookie of [forged, tampered, expired]) {
      const s = await call<QuestsState>('GET', '/api/state', { cookie });
      expect(s.body.address).toBeNull();
      const w = await call('POST', '/api/profile', { cookie });
      expect(w.status).toBe(401);
      expect(w.body.error?.reason).toBe('NO_SESSION');
    }
    expect(payload).toBeTruthy();
    const ok = await call<QuestsState>('GET', '/api/state', { cookie: good });
    expect(ok.body.address).toBe(A);
  });

  it('a session signed out at the API is no session here; reads survive an API outage', async () => {
    await joinAs(A);
    const cookie = cookieOf(A);
    expect((await call<QuestsState>('GET', '/api/state', { cookie })).body.me?.address).toBe(A);
    indexer.down = true;
    const outage = await call<QuestsState>('GET', '/api/state', { cookie });
    expect(outage.status).toBe(200);
    expect(outage.body.me).toBeNull();
    expect((await call('POST', '/api/daily', { cookie })).status).toBe(500);
    indexer.down = false;
    indexer.revokedSigs.add(cookie.split('.')[1] ?? '');
    expect((await call<QuestsState>('GET', '/api/state', { cookie })).body.me).toBeNull();
    const write = await call('POST', '/api/daily', { cookie });
    expect(write.status).toBe(401);
  });

  it('health lists the missing variables by name only', async () => {
    d.env = { ...env, minterMnemonic: null, internalToken: null };
    const r = await call<{ ok: boolean; missingEnv: string[] }>('GET', '/api/health');
    expect(r.status).toBe(503);
    expect(r.body.missingEnv).toEqual(['INTERNAL_TOKEN', 'BADGE_MINTER_MNEMONIC']);
    const s = await call('GET', '/api/state');
    expect(s.status).toBe(503);
    expect(s.body.error?.reason).toBe('NOT_CONFIGURED');
    d.env = env;
  });

  // ---------------------------------------------------------------- joining

  it('joining needs a linked X; it credits Link X and binds the referrer once', async () => {
    indexer.metas.set(A, meta({ x: null, xLinked: false }));
    const no = await call('POST', '/api/profile', { as: A });
    expect(no.status).toBe(403);
    expect(no.body.error?.reason).toBe('X_NOT_LINKED');

    const a = await joinAs(A);
    expect(a.points).toBe(50);
    expect(a.refLink).toBe(`http://localhost:3010/?ref=${a.refCode}`);
    const b = await joinAs(B, 'x-b', 'bob_x', a.refCode.toUpperCase());
    expect(b.referrer).toBe(A);
    // a later join with another code changes nothing
    const again = await joinAs(B, 'x-b', 'bob_x', 'zzzzzzzz');
    expect(again.referrer).toBe(A);
    // the same X account cannot join from a second address
    indexer.metas.set(
      addr(20),
      meta({ x: { id: 'x-a', handle: 'alice_x', createdAt: 0, followers: 1 } }),
    );
    const taken = await call('POST', '/api/profile', { as: addr(20) });
    expect(taken.status).toBe(409);
    expect(taken.body.error?.reason).toBe('X_TAKEN');
  });

  it('state lists the season quests with the caller progress; placeholder links stay hidden', async () => {
    const out = await call<QuestsState>('GET', '/api/state');
    expect(out.body.season?.active).toBe(true);
    expect(out.body.me).toBeNull();
    const ids = out.body.quests.map((q) => q.id);
    // a placeholder in chain.json brand.x / brand.telegram hides the quest; the repost post is not set
    expect(ids.includes('s1-follow-x')).toBe(!BRAND.x.includes('<'));
    expect(ids.includes('s1-join-telegram')).toBe(!BRAND.telegram.includes('<'));
    expect(ids).not.toContain('s1-repost-launch');
    expect(ids).toContain('s1-deploy-coin');
    const deploy = out.body.quests.find((q) => q.id === 's1-deploy-coin')!;
    expect(deploy.action).toBe('http://localhost:3003/create?ref=quests');
    expect(out.body.quests.find((q) => q.id === 's1-get-degen')!.title).toBe('Get test DEGEN');
    await joinAs(A);
    const me = await call<QuestsState>('GET', '/api/state', { as: A });
    expect(me.body.me?.points).toBe(50);
    expect(me.body.quests.find((q) => q.id === 's1-link-x')!.state).toBe('done');
    const quote = me.body.quests.find((q) => q.id === 's1-quote-ref')!;
    expect(quote.action).toContain(encodeURIComponent(`?ref=${me.body.me!.refCode}`));
  });

  // ---------------------------------------------------------------- check types

  it('a timer quest cannot be claimed before its wait, whatever the client sends', async () => {
    await joinAs(A);
    await sql`update quests set action_url = 'https://t.me/degen_test' where id = 's1-join-telegram'`;
    try {
      const noOpen = await call('POST', '/api/quests/s1-join-telegram/verify', { as: A });
      expect(noOpen.body.error?.reason).toBe('NOT_OPENED');
      const opened = await call<QuestView>('POST', '/api/quests/s1-join-telegram/open', { as: A });
      expect(opened.body.state).toBe('open');
      expect(opened.body.readyAt).toBeGreaterThan(Date.now() + 15_000);
      const early = await call('POST', '/api/quests/s1-join-telegram/verify', {
        as: A,
        body: { openedAt: 0, done: true, url: 'x' },
      });
      expect(early.status).toBe(409);
      expect(early.body.error?.reason).toBe('WAIT');
      expect(early.body.error?.retryAt).toBe(opened.body.readyAt);
      // time passes on the database clock only
      await sql`update quest_progress set opened_at = now() - interval '25 seconds'
                 where address = ${A} and quest_id = 's1-join-telegram'`;
      const ok = await call<QuestVerifyResult>('POST', '/api/quests/s1-join-telegram/verify', {
        as: A,
      });
      expect(ok.body).toMatchObject({ outcome: 'credited', credited: 25 });
      expect(ok.body.quest.state).toBe('done');
    } finally {
      await sql`update quests set action_url = 'brand:telegram' where id = 's1-join-telegram'`;
    }
  });

  it('an on-chain quest is checked through the indexer: progress, then one credit', async () => {
    await joinAs(A);
    indexer.checks.set(`${A}:curve_buy_count`, {
      done: false,
      progress: 2,
      target: 5,
      evidence: ['T1', 'T2'],
    });
    const p = await call<QuestVerifyResult>('POST', '/api/quests/s1-curve-buys/verify', { as: A });
    expect(p.body.outcome).toBe('progress');
    expect(p.body.quest).toMatchObject({ state: 'progress', progress: 2, target: 5 });
    const [season] = await sql`select starts_at from seasons where id = 's1'`;
    expect(indexer.calls[0]).toEqual({
      address: A,
      quest: 'curve_buy_count',
      params: {
        distinct: 5,
        since: (season!['starts_at'] as Date).getTime(),
        minTrade: '10000000',
      },
    });
    indexer.checks.set(`${A}:curve_buy_count`, {
      done: true,
      progress: 5,
      target: 5,
      evidence: ['T1'],
    });
    const done = await call<QuestVerifyResult>('POST', '/api/quests/s1-curve-buys/verify', {
      as: A,
    });
    expect(done.body).toMatchObject({ outcome: 'credited', credited: 250 });
    expect(done.body.me.points).toBe(300);
    const again = await call<QuestVerifyResult>('POST', '/api/quests/s1-curve-buys/verify', {
      as: A,
    });
    expect(again.body).toMatchObject({ outcome: 'already', credited: 0 });
    expect(indexer.calls).toHaveLength(2);
    const [ev] =
      await sql`select evidence from quest_progress where address = ${A} and quest_id = 's1-curve-buys'`;
    expect(ev!['evidence']).toEqual(['T1']);
  });

  it('stake and validator checks get no `since`; volume checks get the trade floor', async () => {
    await joinAs(A);
    await call('POST', '/api/quests/s1-stake/verify', { as: A });
    await call('POST', '/api/quests/s1-validator/verify', { as: A });
    await call('POST', '/api/quests/s1-swap-volume/verify', { as: A });
    expect(indexer.calls.map((c) => c.params)).toEqual([
      { min: '10000000' },
      { days: 7, uptime: 95 },
      expect.objectContaining({ min: '1000000000', minTrade: '10000000' }),
    ]);
  });

  it('anti-sybil: a heavy first funder holds the address for review instead of crediting', async () => {
    await joinAs(A);
    indexer.metas.set(A, meta({ firstFunder: FUNDER }));
    indexer.metas.set(FUNDER, meta({ fundedCount: 40, x: null }));
    indexer.checks.set(`${A}:launch_token`, {
      done: true,
      progress: 1,
      target: 1,
      evidence: ['T'],
    });
    const r = await call('POST', '/api/quests/s1-deploy-coin/verify', { as: A });
    expect(r.status).toBe(403);
    expect(r.body.error?.reason).toBe('REVIEW');
    expect(indexer.calls).toHaveLength(0);
    const [p] = await sql`select flags from profiles where address = ${A}`;
    expect(p!['flags']).toMatchObject({ sybil: { funder: FUNDER, funded: 40 } });
    const s = await call<QuestsState>('GET', '/api/state', { as: A });
    expect(s.body.me?.held).toBe(true);
    expect(s.body.quests.find((q) => q.id === 's1-deploy-coin')!.state).toBe('review');
    // an operator clears it: on-chain quests count again
    await sql`select admin_review('test', ${A}, 'ok')`;
    const ok = await call<QuestVerifyResult>('POST', '/api/quests/s1-deploy-coin/verify', {
      as: A,
    });
    expect(ok.body.outcome).toBe('credited');
  });

  it('allowlisted funders (the faucet) never mark a cluster', async () => {
    await joinAs(A);
    await sql`insert into app_config (key, value) values ('faucet_addresses', ${sql.json([FAUCET])})`;
    indexer.metas.set(A, meta({ firstFunder: FAUCET }));
    indexer.metas.set(FAUCET, meta({ fundedCount: 5000, x: null }));
    indexer.checks.set(`${A}:launch_token`, {
      done: true,
      progress: 1,
      target: 1,
      evidence: ['T'],
    });
    const r = await call<QuestVerifyResult>('POST', '/api/quests/s1-deploy-coin/verify', { as: A });
    expect(r.body.outcome).toBe('credited');
    // and "Get test DEGEN" counts the faucet's transfer
    const g = await call<QuestVerifyResult>('POST', '/api/quests/s1-get-degen/verify', { as: A });
    expect(g.body).toMatchObject({ outcome: 'credited', credited: 50 });
  });

  it('"Get test DEGEN" waits for a transfer from a listed faucet address', async () => {
    await joinAs(A);
    await sql`insert into app_config (key, value) values ('faucet_addresses', ${sql.json([FAUCET])})`;
    indexer.metas.set(A, meta({ firstFunder: FUNDER }));
    const r = await call<QuestVerifyResult>('POST', '/api/quests/s1-get-degen/verify', { as: A });
    expect(r.body.outcome).toBe('progress');
    expect(r.body.quest.state).toBe('todo');
  });

  it('link quests: a post of the linked X account, once', async () => {
    await joinAs(A);
    await joinAs(B, 'x-b', 'bob_x');
    const v = (as: string, url: unknown) =>
      call<QuestVerifyResult>('POST', '/api/quests/s1-quote-ref/verify', { as, body: { url } });
    expect((await v(A, 'https://example.com/alice_x/status/1')).body.error?.reason).toBe(
      'BAD_LINK',
    );
    expect((await v(A, 'https://x.com/someone/status/1')).body.error?.reason).toBe(
      'HANDLE_MISMATCH',
    );
    const ok = await v(A, 'https://twitter.com/Alice_X/status/1777?s=20');
    expect(ok.body).toMatchObject({ outcome: 'credited', credited: 75 });
    // bob cannot reuse alice's post (and it is not his handle anyway): use a post with his handle
    expect((await v(B, 'https://x.com/bob_x/status/1777')).body.error?.reason).toBe('LINK_USED');
  });

  it('rate limits per address answer 429 with retry-after', async () => {
    await joinAs(A);
    await sql`insert into app_config (key, value) values ('rate_address_per_min', '2')`;
    await sql`truncate rate_limits`;
    // stay clear of a minute boundary: the windows are fixed
    while (Date.now() % 60_000 > 58_000) await new Promise((r) => setTimeout(r, 200));
    expect((await call('POST', '/api/daily', { as: A })).status).toBe(200);
    expect((await call('POST', '/api/daily', { as: A })).status).toBe(200);
    const r = await call('POST', '/api/daily', { as: A });
    expect(r.status).toBe(429);
    expect(r.body.error?.reason).toBe('RATE_LIMITED');
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('daily check-in once a day', async () => {
    await joinAs(A);
    const one = await call<DailyResult>('POST', '/api/daily', { as: A });
    expect(one.body).toMatchObject({ outcome: 'credited', credited: 20, streak: 1 });
    expect(one.body.me).toMatchObject({ checkedInToday: true, streak: 1, points: 70 });
    const two = await call<DailyResult>('POST', '/api/daily', { as: A });
    expect(two.body).toMatchObject({ outcome: 'already', credited: 0 });
    const s = await call<QuestsState>('GET', '/api/state', { as: A });
    expect(s.body.quests.find((q) => q.id === 's1-daily')!.state).toBe('done');
  });

  it('leaderboard and referrals', async () => {
    const a = await joinAs(A);
    await joinAs(B, 'x-b', 'bob_x', a.refCode);
    const lb = await call<Leaderboard>('GET', '/api/leaderboard?limit=5', { as: B });
    expect(lb.body.rows.map((r) => [r.rank, r.address, r.xHandle, r.points])).toEqual([
      [1, A, 'alice_x', 50],
      [2, B, 'bob_x', 50],
    ]);
    expect(lb.body.me).toEqual({ rank: 2, points: 50 });
    const refs = await call<Referrals>('GET', '/api/referrals', { as: A });
    expect(refs.body).toMatchObject({
      code: a.refCode,
      required: 5,
      reward: 300,
      minXAgeDays: 30,
      minFollowers: 10,
    });
    expect(refs.body.invitees).toEqual([
      expect.objectContaining({ address: B, xHandle: 'bob_x', status: 'pending', onchainDone: 0 }),
    ]);
    expect((await call('GET', '/api/referrals')).status).toBe(401);
  });

  // ---------------------------------------------------------------- badges

  it('a badge claim checks the criteria, mints once and is idempotent', async () => {
    await joinAs(A);
    await sql`update badges set collection = ${addr(30)} where id = 's1-recruit'`;
    const early = await call('POST', '/api/badges/s1-recruit/claim', { as: A });
    expect(early.status).toBe(403);
    expect(early.body.error?.reason).toBe('NOT_ELIGIBLE');
    await sql`insert into app_config (key, value) values ('faucet_addresses', ${sql.json([FAUCET])})`;
    await call('POST', '/api/quests/s1-get-degen/verify', { as: A });
    indexer.checks.set(`${A}:launch_token`, {
      done: true,
      progress: 1,
      target: 1,
      evidence: ['T'],
    });
    await call('POST', '/api/quests/s1-deploy-coin/verify', { as: A });
    const list = await call<BadgeView[]>('GET', '/api/badges', { as: A });
    const recruit = list.body.find((b) => b.id === 's1-recruit')!;
    expect(recruit.eligible).toBe(true);
    expect(recruit.criteria.every((c) => c.ok)).toBe(true);
    const [one, two] = await Promise.all([
      call<BadgeView>('POST', '/api/badges/s1-recruit/claim', { as: A }),
      call<BadgeView>('POST', '/api/badges/s1-recruit/claim', { as: A }),
    ]);
    const third = await call<BadgeView>('POST', '/api/badges/s1-recruit/claim', { as: A });
    expect([one.status, two.status, third.status]).toEqual([200, 200, 200]);
    expect(third.body.claim?.status).toBe('minted');
    expect(minter.minted).toEqual([[{ collection: addr(30), recipients: [A] }]]);
    const rows = await sql`select status, tx_hash from badge_claims where address = ${A}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!['status']).toBe('minted');
  });

  it('a badge mint does not complete "Mint an NFT"', async () => {
    await joinAs(A);
    await sql`insert into badges (id, season_id, symbol, title, description, criteria, collection)
              values ('s1-test', 's1', 'S1TST', 'Test', 'Test', '{}', ${addr(31)})
              on conflict (id) do nothing`;
    await sql`insert into badge_claims (address, badge_id, status, tx_hash)
              values (${A}, 's1-test', 'minted', ${'B'.repeat(64)})`;
    // the indexer sees one mint to A: the badge
    indexer.checks.set(`${A}:nft_mint`, {
      done: true,
      progress: 1,
      target: 1,
      evidence: ['b'.repeat(64)],
    });
    const r = await call<QuestVerifyResult>('POST', '/api/quests/s1-nft-mint/verify', { as: A });
    expect(r.body.outcome).toBe('progress');
    expect(r.body.credited).toBe(0);
    // a real mint on top of it counts
    indexer.checks.set(`${A}:nft_mint`, {
      done: true,
      progress: 2,
      target: 1,
      evidence: ['C'.repeat(64), 'B'.repeat(64)],
    });
    const ok = await call<QuestVerifyResult>('POST', '/api/quests/s1-nft-mint/verify', { as: A });
    expect(ok.body.outcome).toBe('credited');
    const [ev] = await sql<Array<{ evidence: string[] }>>`
      select evidence from quest_progress where address = ${A} and quest_id = 's1-nft-mint'`;
    expect(ev?.evidence).toEqual(['C'.repeat(64)]);
  });

  it('a refused batch is retried one claim per tx so one bad recipient cannot sink the rest', async () => {
    await joinAs(A);
    await joinAs(B, 'x-b', 'bob_x');
    await sql`update badges set collection = ${addr(30)} where id = 's1-recruit'`;
    await sql`insert into badge_claims (address, badge_id) values (${A}, 's1-recruit'), (${B}, 's1-recruit')`;
    minter.refuse = B;
    const { drainBadges } = await import('../netlify/lib/badges.ts');
    const r = await drainBadges(d, () => minter, { budgetMs: 5000 });
    expect(r.ran).toBe(true);
    const rows = await sql`select address, status, attempts from badge_claims order by address`;
    const byAddr = Object.fromEntries(rows.map((x) => [x['address'], x]));
    expect(byAddr[A]).toMatchObject({ status: 'minted' });
    expect(byAddr[B]).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('a badge without a collection, or a busy minter lease, does not mint', async () => {
    await joinAs(A);
    const r = await call('POST', '/api/badges/s1-trencher/claim', { as: A });
    expect(r.status).toBe(503);
    expect(r.body.error?.reason).toBe('NOT_CONFIGURED');
    await sql`update minter_lease set holder = 'other', until = now() + interval '1 minute'`;
    const { drainBadges } = await import('../netlify/lib/badges.ts');
    expect(await drainBadges(d, () => minter, { budgetMs: 1000 })).toEqual({
      ran: false,
      minted: 0,
    });
  });

  it('badge art and metadata are public and escaped', async () => {
    await sql`update badges set title = 'Recruit <script>' where id = 's1-recruit'`;
    try {
      const res = await handle(
        new Request(`${ORIGIN}/api/badges/s1-recruit/image.svg`),
        { ip: '1' },
        d,
      );
      const svg = await res.text();
      expect(res.headers.get('content-type')).toBe('image/svg+xml');
      expect(svg).toContain('Recruit &lt;script&gt;');
      expect(svg).not.toContain('<script');
      const m = await call<{ name: string; image: string }>(
        'GET',
        '/api/badges/s1-recruit/meta.json',
      );
      expect(m.headers.get('cache-control')).toBe('public, max-age=300');
      expect(m.body.image).toMatch(
        /^https:\/\/quests\.[^/]+\/api\/badges\/s1-recruit\/image\.svg$/,
      );
      // token_uri after the reveal: base_uri + id + ".json" (01 §10)
      const t = await call<{ name: string }>('GET', '/api/badges/s1-recruit/7.json');
      expect(t.status).toBe(200);
      expect(t.body.name).toBe(m.body.name);
      expect((await call('GET', '/api/badges/s1-recruit/x.json')).status).toBe(404);
    } finally {
      await sql`update badges set title = 'Season 1 Recruit' where id = 's1-recruit'`;
    }
  });
});
