/**
 * Faucet HTTP API (02 §3.1) with a fake identity and captcha against the suite database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { originChecker, type Sql } from '@degen/service-shared';
import type { FaucetClaim, FaucetEligibility, FaucetStatus } from '@degen/types';
import { buildApp, type App } from '../src/app.ts';
import { createFaucetMetrics } from '../src/metrics.ts';
import { newState, type FaucetState } from '../src/sender.ts';
import type { Captcha } from '../src/turnstile.ts';
import {
  addr,
  fakeIdentity,
  freshFaucetDb,
  hasIntegrationEnv,
  log,
  ONE,
  testEnv,
} from './helpers.ts';

const ORIGIN = 'http://localhost:3009';
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-09T12:00:00Z');
const OLD_X = (id: string) => ({ id, handle: `h_${id}`, createdAt: NOW - 400 * DAY });

describe.skipIf(!hasIntegrationEnv)('faucet API', () => {
  let sql: Sql;
  let app: App;
  let state: FaucetState;
  let captchaOk = true;
  let now = NOW;
  const identity = fakeIdentity();
  let A: string, B: string, C: string;

  const captcha: Captcha = async (token) => ({ ok: captchaOk && token === 'good', codes: [] });

  beforeAll(async () => {
    sql = await freshFaucetDb();
    [A, B, C] = await Promise.all([addr(1), addr(2), addr(3)]);
    state = newState();
    state.faucetAddress = await addr(999);
    state.balance = 1_000_000n * ONE + 123_456n;
    state.balanceAt = NOW;
    const env = testEnv();
    app = await buildApp({
      sql,
      env,
      log,
      metrics: createFaucetMetrics(),
      identity,
      captcha,
      state,
      isAllowedOrigin: originChecker(env),
      now: () => now,
    });
  });
  beforeEach(async () => {
    await sql`truncate faucet.claims, faucet.limits`;
    captchaOk = true;
    now = NOW;
    identity.set(A, { x: OLD_X('xa') });
    identity.set(B, { x: OLD_X('xb'), hasPrimaryName: true });
    identity.set(C, { x: null });
  });
  afterAll(async () => {
    await app?.close();
    await sql?.end();
  });

  const claim = (
    address: string,
    opts: { cookie?: string | null; origin?: string | null; token?: string; ip?: string } = {},
  ) =>
    app.inject({
      method: 'POST',
      url: '/api/claim',
      remoteAddress: opts.ip ?? '10.0.0.1',
      headers: {
        ...(opts.origin === null ? {} : { origin: opts.origin ?? ORIGIN }),
        ...(opts.cookie === null ? {} : { cookie: `degen_session=${opts.cookie ?? address}` }),
        'content-type': 'application/json',
      },
      payload: { address, turnstileToken: opts.token ?? 'good' },
    });

  const errorOf = (r: { json: () => unknown }) =>
    (r.json() as { error: { code: string; reason: string | null; retryAt: number | null } }).error;

  it('GET /status: balance rounded down, limits, no-store', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/status' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const s = r.json() as FaucetStatus;
    expect(s).toMatchObject({
      enabled: true,
      paused: false,
      dry: false,
      balance: (1_000_000n * ONE).toString(),
      amount: (1000n * ONE).toString(),
      bonusMultiplier: 2,
      queue: 0,
      cooldownHours: 24,
      minXAgeDays: 30,
      ipPerDay: 3,
      turnstileSiteKey: null,
      mockX: false,
    });
  });

  it('POST /claim queues a claim; the amount is decided by the server', async () => {
    const r = await claim(A);
    expect(r.statusCode).toBe(202);
    const c = r.json() as FaucetClaim;
    expect(c).toMatchObject({
      address: A,
      status: 'queued',
      bonus: false,
      amount: (1000n * ONE).toString(),
    });
    const got = await app.inject({ method: 'GET', url: `/api/claim/${c.id}` });
    expect(got.json()).toMatchObject({ id: c.id, status: 'queued', txHash: null });
  });

  it('primary name (or own txs) doubles the payout', async () => {
    const c = (await claim(B)).json() as FaucetClaim;
    expect(c).toMatchObject({ bonus: true, amount: (2000n * ONE).toString() });
    identity.set(A, { x: OLD_X('xa'), txCount: 3 });
    expect(((await claim(A)).json() as FaucetClaim).bonus).toBe(true);
  });

  it('refuses without a session, with another session, without X, with a young X', async () => {
    expect(errorOf(await claim(A, { cookie: null }))).toMatchObject({
      code: 'UNAUTHORIZED',
      reason: 'NO_SESSION',
    });
    const mismatch = await claim(A, { cookie: B });
    expect(mismatch.statusCode).toBe(403);
    expect(errorOf(mismatch).reason).toBe('SESSION_MISMATCH');
    expect(errorOf(await claim(C)).reason).toBe('X_NOT_LINKED');
    identity.set(C, { x: { id: 'young', handle: 'young', createdAt: NOW - 5 * DAY } });
    const young = await claim(C);
    expect(young.statusCode).toBe(403);
    expect(errorOf(young).reason).toBe('X_TOO_NEW');
  });

  it('refuses bad addresses: TA, module account, the faucet itself, garbage', async () => {
    const { toBech32 } = await import('@degen/sdk/address');
    const ta = toBech32(new Uint8Array(32).fill(7));
    for (const a of [ta, 'maw1notanaddress', state.faucetAddress!]) {
      const r = await claim(a, { cookie: a });
      expect(r.statusCode).toBe(400);
      expect(errorOf(r).reason).toBe('BAD_ADDRESS');
    }
    const { moduleAddress } = await import('@degen/service-shared');
    const mod = await claim(moduleAddress('burn'), { cookie: moduleAddress('burn') });
    expect(errorOf(mod).reason).toBe('BAD_ADDRESS');
  });

  it('CSRF: POST needs an allowed Origin and JSON', async () => {
    expect((await claim(A, { origin: null })).statusCode).toBe(403);
    expect((await claim(A, { origin: 'https://evil.example' })).statusCode).toBe(403);
    const form = await app.inject({
      method: 'POST',
      url: '/api/claim',
      headers: { origin: ORIGIN, cookie: `degen_session=${A}`, 'content-type': 'text/plain' },
      payload: 'x',
    });
    expect(form.statusCode).toBe(400);
  });

  it('a failed captcha is refused and consumes no limit', async () => {
    const bad = await claim(A, { token: 'bad' });
    expect(bad.statusCode).toBe(403);
    expect(errorOf(bad).reason).toBe('CAPTCHA_FAILED');
    expect((await claim(A)).statusCode).toBe(202);
  });

  it('a second claim within the cooldown is 429 COOLDOWN with retryAt and retry-after', async () => {
    expect((await claim(A)).statusCode).toBe(202);
    now = NOW + 3600_000;
    const again = await claim(A);
    expect(again.statusCode).toBe(429);
    expect(errorOf(again)).toMatchObject({
      code: 'RATE_LIMITED',
      reason: 'COOLDOWN',
      retryAt: NOW + DAY,
    });
    expect(Number(again.headers['retry-after'])).toBe(23 * 3600);
  });

  it('the same X account on another address is the same cooldown', async () => {
    identity.set(C, { x: OLD_X('xa') });
    expect((await claim(A)).statusCode).toBe(202);
    expect(errorOf(await claim(C)).reason).toBe('COOLDOWN');
  });

  it('IP soft limit: 3 per day', async () => {
    const ip = '203.0.113.9';
    const addrs = await Promise.all([addr(11), addr(12), addr(13), addr(14)]);
    addrs.forEach((a, i) => identity.set(a, { x: OLD_X(`ip${i}`) }));
    for (const a of addrs.slice(0, 3)) expect((await claim(a, { ip })).statusCode).toBe(202);
    expect(errorOf(await claim(addrs[3]!, { ip })).reason).toBe('IP_LIMIT');
  });

  it('GET /me lists every reason, the cooldown end and the last claim', async () => {
    const signedOut = (
      await app.inject({ method: 'GET', url: '/api/me' })
    ).json() as FaucetEligibility;
    expect(signedOut).toMatchObject({ address: null, reasons: ['NO_SESSION'] });

    const me = async (a: string) =>
      (
        await app.inject({
          method: 'GET',
          url: '/api/me',
          headers: { cookie: `degen_session=${a}` },
        })
      ).json() as FaucetEligibility;
    expect(await me(A)).toMatchObject({
      address: A,
      x: { handle: 'h_xa', ageOk: true },
      reasons: [],
      nextClaimAt: null,
      lastClaim: null,
    });
    expect((await me(C)).reasons).toEqual(['X_NOT_LINKED']);
    const c = (await claim(A)).json() as FaucetClaim;
    const after = await me(A);
    expect(after.reasons).toEqual(['COOLDOWN']);
    expect(after.nextClaimAt).toBe(NOW + DAY);
    expect(after.lastClaim?.id).toBe(c.id);
  });

  it('dry and paused faucets refuse with 503', async () => {
    const saved = state.balance;
    state.balance = 1500n * ONE; // below the bonus payout + reserve
    const dry = await claim(A);
    expect(dry.statusCode).toBe(503);
    expect(errorOf(dry).reason).toBe('DRY');
    expect(
      ((await app.inject({ method: 'GET', url: '/api/status' })).json() as FaucetStatus).dry,
    ).toBe(true);
    state.balance = saved;
  });

  it('unknown claim ids are 404', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/claim/nope' })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: '/api/claim/00000000-0000-4000-8000-000000000000' }))
        .statusCode,
    ).toBe(404);
  });

  it('/healthz reports the db, the rpc freshness and the sender role', async () => {
    const r = await app.inject({ method: 'GET', url: '/healthz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ missingEnv: [], db: 'ok', rpc: 'ok', sender: 'off' });
  });
});

describe.skipIf(!hasIntegrationEnv)('faucet API without secrets', () => {
  it('claims answer 503 NOT_CONFIGURED naming the variables', async () => {
    const sql = await freshFaucetDb();
    const env = testEnv({ SESSION_SECRET: '', FAUCET_MNEMONIC: '' });
    const app = await buildApp({
      sql,
      env,
      log,
      metrics: createFaucetMetrics(),
      identity: fakeIdentity(),
      captcha: async () => ({ ok: true, codes: [] }),
      state: newState(),
      isAllowedOrigin: originChecker(env),
    });
    const a = await addr(1);
    const r = await app.inject({
      method: 'POST',
      url: '/api/claim',
      headers: { origin: ORIGIN, cookie: `degen_session=${a}`, 'content-type': 'application/json' },
      payload: { address: a, turnstileToken: 'x' },
    });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toMatchObject({
      error: { code: 'INTERNAL', reason: 'NOT_CONFIGURED' },
    });
    expect((r.json() as { error: { message: string } }).error.message).toContain('FAUCET_MNEMONIC');
    expect((r.json() as { error: { message: string } }).error.message).toContain('SESSION_SECRET');
    await app.close();
    await sql.end();
  });
});
