import type { WaitlistErrorBody, WaitlistMe, WaitlistState } from '@degen/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { D1Database, Env } from '../../worker/env.ts';
import { handleApi, type Deps } from '../../worker/router.ts';
import { avatarUrl } from '../../worker/x.ts';
import { signToken } from '../../worker/crypto.ts';
import {
  BRAND_TEST,
  Browser,
  SECRET,
  SITE,
  baseEnv,
  fakeUpstreams,
  platform,
  type Upstreams,
} from './harness.ts';

let proxy: Awaited<ReturnType<typeof platform>>;
let db: D1Database;
let up: Upstreams;
let clock: number;
let deps: Deps;

const T0 = Date.parse('2027-01-10T12:00:00.000Z');
const PIC = 'https://pbs.twimg.com/profile_images/1600000000000000000/AbC-d_e';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const alice = { id: '1001', username: 'alice_trench', followers: 50, image: `${PIC}_normal.jpg` };
const bob = { id: '1002', username: 'bob_trench', followers: 12 };
const carol = { id: '1003', username: 'carol_new', followers: 300 };

beforeAll(async () => {
  proxy = await platform();
  db = proxy.env.DB;
}, 60_000);

afterAll(async () => {
  await proxy?.dispose();
});

beforeEach(async () => {
  await db.batch(['entrants', 'rate_limits'].map((t) => db.prepare(`DELETE FROM ${t}`)));
  up = fakeUpstreams();
  clock = T0;
  deps = { fetch: up.fetch, now: () => clock, brand: BRAND_TEST };
});

const env = (extra: Partial<Env> = {}) => baseEnv(db, extra);
const browser = (extra: Partial<Env> = {}, ip?: string) => new Browser(env(extra), deps, ip);

/** A tap on a link of the site: a same-origin top-level navigation, as browsers label it. */
const NAV = {
  'sec-fetch-site': 'same-origin',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
};
const PANEL = `${SITE}/waitlist/#enlist`;

async function stateOf(b: Browser) {
  const r = await b.json<WaitlistState>('GET', '/api/state');
  expect(r.status).toBe(200);
  return r.body;
}

describe('configuration and public state', () => {
  it('reports missing variables and stays closed without them', async () => {
    const b = new Browser({ DB: db, SITE_URL: SITE }, deps);
    const h = await b.json<{ ok: boolean; missingEnv: string[] }>('GET', '/api/health');
    expect(h.status).toBe(503);
    expect(h.body.missingEnv).toEqual(['SESSION_SECRET', 'X_CLIENT_ID']);
    const s = await stateOf(b);
    expect(s.open).toBe(false);
    const start = await b.json<WaitlistErrorBody>('POST', '/api/auth/x/start', {});
    expect(start.status).toBe(503);
    expect(start.body.error.reason).toBe('NOT_CONFIGURED');
    expect(start.body.error.message).toContain('SESSION_SECRET');
  });

  it('answers the line size and the project handle, nothing about tasks or points', async () => {
    const s = await stateOf(browser());
    expect(s).toEqual({
      open: true,
      total: 0,
      xHandle: 'trenchtest',
      turnstileSiteKey: null,
      me: null,
      now: T0,
    });
    deps.brand = { x: 'https://x.com/<handle>' };
    expect((await stateOf(new Browser(baseEnv(db), deps))).xHandle).toBeNull();
  });

  it('removed task, leaderboard and referral routes answer 404', async () => {
    const b = browser();
    await b.signIn(up, alice);
    for (const [m, path] of [
      ['GET', '/api/leaderboard'],
      ['POST', '/api/tasks/x_follow/open'],
      ['POST', '/api/tasks/x_follow/verify'],
    ] as const) {
      const r = await b.request(m, path, m === 'POST' ? {} : undefined);
      expect(r.status, path).toBe(404);
    }
  });
});

describe('X sign-in', () => {
  it('runs OAuth 2.0 with PKCE, puts the entrant in line once and never keeps the token', async () => {
    const b = browser();
    const start = await b.json<{ url: string }>('POST', '/api/auth/x/start', {});
    expect(start.status).toBe(200);
    const auth = new URL(start.body.url);
    expect(`${auth.origin}${auth.pathname}`).toBe('https://x.com/i/oauth2/authorize');
    expect(auth.searchParams.get('redirect_uri')).toBe(`${SITE}/api/auth/x/callback`);
    expect(auth.searchParams.get('scope')).toBe('users.read tweet.read');
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    expect(b.jar.has('wl_x_oauth')).toBe(true);

    const loc = await b.signIn(up, alice);
    expect(loc).toBe(`${SITE}/waitlist/?x=linked#enlist`);
    expect(b.jar.has('wl_session')).toBe(true);
    expect(b.jar.has('wl_x_oauth')).toBe(false);
    expect(up.calls).toContain('POST https://api.x.com/2/oauth2/revoke');

    const s = await stateOf(b);
    expect(s.me).toEqual({
      xHandle: 'alice_trench',
      xName: 'alice_trench',
      avatar: true,
      email: null,
      spot: 1,
      status: 'ok',
      joinedAt: T0,
    });
    expect(s.total).toBe(1);

    clock += 60_000;
    await b.signIn(up, { ...alice, username: 'alice_renamed' });
    const again = await stateOf(b);
    expect(again.me).toMatchObject({ xHandle: 'alice_renamed', spot: 1, joinedAt: T0 });
    expect(again.total).toBe(1);
    const cols = await db.prepare('SELECT * FROM entrants').first<Record<string, unknown>>();
    expect(Object.keys(cols ?? {}).some((k) => /token|points|ref/i.test(k))).toBe(false);
    expect(JSON.stringify(cols)).not.toContain(up.lastToken);
    expect(cols?.x_avatar).toBe(`${PIC}_400x400.jpg`);
  });

  it('refuses a forged or expired state, reports a denial and pauses new sign-ups only', async () => {
    const b = browser();
    await b.json('POST', '/api/auth/x/start', {});
    const forged = await b.request('GET', '/api/auth/x/callback?state=nope&code=c');
    expect(forged.headers.get('location')).toBe(`${SITE}/waitlist/?x=expired#enlist`);

    await b.json('POST', '/api/auth/x/start', {});
    const denied = await b.request('GET', '/api/auth/x/callback?error=access_denied&state=x');
    expect(denied.headers.get('location')).toBe(`${SITE}/waitlist/?x=denied#enlist`);

    const late = browser();
    const start = await late.json<{ url: string }>('POST', '/api/auth/x/start', {});
    const state = new URL(start.body.url).searchParams.get('state');
    up.codes.set('late-code', alice);
    clock += 11 * 60_000;
    const exp = await late.request('GET', `/api/auth/x/callback?state=${state}&code=late-code`);
    expect(exp.headers.get('location')).toBe(`${SITE}/waitlist/?x=expired#enlist`);

    await browser().signIn(up, alice);
    const paused = browser({ WAITLIST_OPEN: '0' });
    const closed = await paused.json<WaitlistErrorBody>('POST', '/api/auth/x/start', {});
    expect(closed.status).toBe(503);
    expect(closed.body.error.reason).toBe('CLOSED');
    expect((await stateOf(paused)).open).toBe(false);
  });

  it('direct start: a tap on the site lands on X in one hop, then the callback signs in', async () => {
    const b = browser();
    const r = await b.request('GET', '/api/auth/x/start', undefined, NAV);
    expect(r.status).toBe(302);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const auth = new URL(r.headers.get('location') ?? '');
    expect(`${auth.origin}${auth.pathname}`).toBe('https://x.com/i/oauth2/authorize');
    expect(auth.searchParams.get('redirect_uri')).toBe(`${SITE}/api/auth/x/callback`);
    expect(auth.searchParams.get('client_id')).toBe('client-id');
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    const oauth = r.headers.getSetCookie().find((c) => c.startsWith('wl_x_oauth='));
    expect(oauth).toMatch(/; Path=\/api\/auth\/x; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/);

    up.codes.set('direct-code', alice);
    const state = auth.searchParams.get('state');
    const cb = await b.request('GET', `/api/auth/x/callback?state=${state}&code=direct-code`);
    expect(cb.headers.get('location')).toBe(`${SITE}/waitlist/?x=linked#enlist`);
    expect((await stateOf(b)).me).toMatchObject({ xHandle: 'alice_trench', spot: 1 });

    // a typed or bookmarked link, and browsers that send no Fetch Metadata, go to X as well
    const typedOrOld: Record<string, string>[] = [
      { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' },
      {},
    ];
    for (const h of typedOrOld) {
      const t = await browser().request('GET', '/api/auth/x/start', undefined, h);
      expect(new URL(t.headers.get('location') ?? '').host).toBe('x.com');
    }
  });

  it('direct start sends other sites, embeds, other hosts and the captcha back to the panel', async () => {
    const b = browser();
    for (const h of [
      { ...NAV, 'sec-fetch-site': 'cross-site' },
      { ...NAV, 'sec-fetch-site': 'same-site' },
      { ...NAV, 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' },
      { ...NAV, 'sec-fetch-dest': 'iframe' },
    ]) {
      const r = await b.request('GET', '/api/auth/x/start', undefined, h);
      expect(r.status, JSON.stringify(h)).toBe(302);
      expect(r.headers.get('location')).toBe(PANEL);
    }
    expect(b.jar.has('wl_x_oauth')).toBe(false);

    // the same Worker reached on another host (an old workers.dev link)
    const other = await handleApi(
      new Request('https://degen-waitlist.example.workers.dev/api/auth/x/start', { headers: NAV }),
      env(),
      deps,
    );
    expect(other.headers.get('location')).toBe(PANEL);
    expect(other.headers.getSetCookie()).toEqual([]);

    // with Turnstile on, the panel solves the captcha and uses POST
    const ts = browser({ TURNSTILE_SECRET: 'ts-secret', TURNSTILE_SITE_KEY: 'ts-site' });
    expect(
      (await ts.request('GET', '/api/auth/x/start', undefined, NAV)).headers.get('location'),
    ).toBe(PANEL);
    expect(up.calls.some((c) => c.includes('turnstile'))).toBe(false);
  });

  it('direct start says closed or limited instead of going to X', async () => {
    const closed = `${SITE}/waitlist/?x=closed#enlist`;
    const paused = await browser({ WAITLIST_OPEN: '0' }).request(
      'GET',
      '/api/auth/x/start',
      undefined,
      NAV,
    );
    expect(paused.headers.get('location')).toBe(closed);
    const unset = await browser({ X_CLIENT_ID: '' }).request(
      'GET',
      '/api/auth/x/start',
      undefined,
      NAV,
    );
    expect(unset.headers.get('location')).toBe(closed);

    const b = browser({}, '198.51.100.11');
    for (let i = 0; i < 10; i++) {
      const r = await b.request('GET', '/api/auth/x/start', undefined, NAV);
      expect(new URL(r.headers.get('location') ?? '').host).toBe('x.com');
    }
    const limited = await b.request('GET', '/api/auth/x/start', undefined, NAV);
    expect(limited.headers.get('location')).toBe(`${SITE}/waitlist/?x=limited#enlist`);
    // the POST start shares the same budget
    expect((await b.request('POST', '/api/auth/x/start', {})).status).toBe(429);
  });

  it('a flood of callbacks from one IP comes back as limited', async () => {
    const b = browser({}, '198.51.100.12');
    for (let i = 0; i < 20; i++) {
      const r = await b.request('GET', '/api/auth/x/callback?state=s&code=c');
      expect(r.headers.get('location')).toBe(`${SITE}/waitlist/?x=expired#enlist`);
    }
    const r = await b.request('GET', '/api/auth/x/callback?state=s&code=c');
    expect(r.headers.get('location')).toBe(`${SITE}/waitlist/?x=limited#enlist`);
  });

  it('ignores a ref code from an old invite link', async () => {
    const b = browser();
    const start = await b.json<{ url: string }>('POST', '/api/auth/x/start', { ref: 'ABCD2345' });
    expect(start.status).toBe(200);
    await b.signIn(up, bob);
    expect((await stateOf(b)).me).toMatchObject({ xHandle: 'bob_trench', spot: 1 });
  });
});

describe('the line', () => {
  it('orders by sign-up; deletions and held accounts move people up, nothing else does', async () => {
    const a = browser();
    await a.signIn(up, alice);
    clock += 1000;
    const b = browser();
    await b.signIn(up, bob);
    clock += 1000;
    const c = browser();
    await c.signIn(up, carol);
    expect((await stateOf(a)).me?.spot).toBe(1);
    expect((await stateOf(b)).me?.spot).toBe(2);
    expect((await stateOf(c)).me?.spot).toBe(3);

    // signing in again keeps the spot
    clock += 1000;
    await c.signIn(up, carol);
    expect((await stateOf(c)).me?.spot).toBe(3);

    await db
      .prepare("UPDATE entrants SET status = 'review' WHERE x_user_id = ?")
      .bind(bob.id)
      .run();
    const held = await stateOf(b);
    expect(held.me).toMatchObject({ status: 'review', spot: null });
    expect(held.total).toBe(2);
    expect((await stateOf(c)).me?.spot).toBe(2);

    await db
      .prepare("UPDATE entrants SET status = 'banned' WHERE x_user_id = ?")
      .bind(bob.id)
      .run();
    const banned = await b.json<WaitlistErrorBody>('PUT', '/api/me/email', { email: null });
    expect(banned.status).toBe(403);
    expect(banned.body.error.reason).toBe('REVIEW');

    await a.request('POST', '/api/me/delete', { confirm: true });
    expect((await stateOf(c)).me?.spot).toBe(1);
    expect((await stateOf(c)).total).toBe(1);
  });
});

describe('the X picture', () => {
  it('keeps only pbs.twimg.com profile images, upgraded to 400×400', () => {
    expect(avatarUrl(`${PIC}_normal.jpg`)).toBe(`${PIC}_400x400.jpg`);
    expect(avatarUrl(`${PIC}_bigger.png`)).toBe(`${PIC}_400x400.png`);
    expect(avatarUrl(`${PIC}_400x400.jpg`)).toBe(`${PIC}_400x400.jpg`);
    for (const bad of [
      'https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png',
      'http://pbs.twimg.com/profile_images/1/a_normal.jpg',
      'https://evil.example/profile_images/1/a_normal.jpg',
      'https://pbs.twimg.com/media/abc.jpg',
      'https://pbs.twimg.com/profile_images/1/a b.jpg',
      'javascript:alert(1)',
      42,
      null,
    ]) {
      expect(avatarUrl(bad), String(bad)).toBeNull();
    }
  });

  it('serves the caller’s own picture through the Worker, private and same-origin', async () => {
    up.images.set(`${PIC}_400x400.jpg`, { bytes: JPEG, type: 'image/jpeg' });
    const anon = browser();
    const out = await anon.json<WaitlistErrorBody>('GET', '/api/me/avatar');
    expect(out.status).toBe(401);
    expect(out.body.error.reason).toBe('NO_SESSION');

    const a = browser();
    await a.signIn(up, alice);
    const res = await a.request('GET', '/api/me/avatar');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
  });

  it('answers NO_AVATAR without a picture, when X drops it or serves something else', async () => {
    const b = browser();
    await b.signIn(up, bob);
    expect((await stateOf(b)).me?.avatar).toBe(false);
    const none = await b.json<WaitlistErrorBody>('GET', '/api/me/avatar');
    expect(none.status).toBe(404);
    expect(none.body.error.reason).toBe('NO_AVATAR');

    const a = browser();
    await a.signIn(up, alice);
    const gone = await a.json<WaitlistErrorBody>('GET', '/api/me/avatar');
    expect(gone.body.error.reason).toBe('NO_AVATAR');

    up.images.set(`${PIC}_400x400.jpg`, {
      bytes: new TextEncoder().encode('<svg/>'),
      type: 'image/svg+xml',
    });
    expect((await a.request('GET', '/api/me/avatar')).status).toBe(404);

    up.images.set(`${PIC}_400x400.jpg`, { bytes: new Uint8Array(1_048_577), type: 'image/jpeg' });
    expect((await a.request('GET', '/api/me/avatar')).status).toBe(404);

    // a redirect is not followed, wherever it points
    up.images.set('https://evil.example/x.jpg', { bytes: JPEG, type: 'image/jpeg' });
    up.images.set(`${PIC}_400x400.jpg`, {
      bytes: JPEG,
      type: 'image/jpeg',
      redirectTo: 'https://evil.example/x.jpg',
    });
    expect((await a.request('GET', '/api/me/avatar')).status).toBe(404);
    expect(up.calls).not.toContain('GET https://evil.example/x.jpg');
  });
});

describe('CSRF and limits', () => {
  it('requires a JSON body from the site origin on unsafe requests', async () => {
    const b = browser();
    const noOrigin = await b.request('POST', '/api/auth/x/start', {}, { origin: '' });
    expect(noOrigin.status).toBe(403);
    const foreign = await b.request(
      'POST',
      '/api/auth/x/start',
      {},
      { origin: 'https://evil.example' },
    );
    expect(foreign.status).toBe(403);
    const form = await b.request('POST', '/api/auth/x/start', {}, { 'content-type': 'text/plain' });
    expect(form.status).toBe(415);
  });

  it('rate-limits sign-in starts per IP and says when to come back', async () => {
    const b = browser({}, '198.51.100.9');
    for (let i = 0; i < 10; i++) {
      expect((await b.request('POST', '/api/auth/x/start', {})).status).toBe(200);
    }
    const res = await b.request('POST', '/api/auth/x/start', {});
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = (await res.json()) as WaitlistErrorBody;
    expect(body.error.reason).toBe('RATE_LIMITED');
    expect(body.error.retryAt).toBeGreaterThan(clock);
    expect(
      (await browser({}, '198.51.100.10').request('POST', '/api/auth/x/start', {})).status,
    ).toBe(200);
  });

  it('checks Turnstile before sign-in when the secret is set', async () => {
    const b = browser({ TURNSTILE_SECRET: 'ts-secret', TURNSTILE_SITE_KEY: 'ts-site' });
    expect((await stateOf(b)).turnstileSiteKey).toBe('ts-site');
    const missing = await b.json<WaitlistErrorBody>('POST', '/api/auth/x/start', {});
    expect(missing.status).toBe(400);
    expect(missing.body.error.reason).toBe('CAPTCHA');
    up.setTurnstile(false);
    const failed = await b.json<WaitlistErrorBody>('POST', '/api/auth/x/start', {
      turnstileToken: 't',
    });
    expect(failed.body.error.reason).toBe('CAPTCHA');
    up.setTurnstile(true);
    expect((await b.json('POST', '/api/auth/x/start', { turnstileToken: 't' })).status).toBe(200);
  });

  it('refuses a Turnstile token solved on another hostname', async () => {
    const b = browser({ TURNSTILE_SECRET: 'ts-secret', TURNSTILE_SITE_KEY: 'ts-site' });
    up.setTurnstileHost('farm.example.net');
    const other = await b.json<WaitlistErrorBody>('POST', '/api/auth/x/start', {
      turnstileToken: 't',
    });
    expect(other.status).toBe(400);
    expect(other.body.error.reason).toBe('CAPTCHA');
    // Cloudflare's test secrets report example.com for every page: no hostname check for them.
    up.setTurnstileHost('example.com');
    const test = browser({
      TURNSTILE_SECRET: '1x0000000000000000000000000000000AA',
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    });
    expect((await test.json('POST', '/api/auth/x/start', { turnstileToken: 't' })).status).toBe(
      200,
    );
  });

  it('closes sign-up when Turnstile is half configured', async () => {
    for (const [vars, missing] of [
      [{ TURNSTILE_SITE_KEY: 'ts-site' }, 'TURNSTILE_SECRET'],
      [{ TURNSTILE_SECRET: 'ts-secret' }, 'TURNSTILE_SITE_KEY'],
    ] as const) {
      const b = browser(vars);
      const s = await stateOf(b);
      expect(s.open).toBe(false);
      expect(s.turnstileSiteKey).toBeNull();
      const health = await b.json<{ missingEnv: string[] }>('GET', '/api/health');
      expect(health.status).toBe(503);
      expect(health.body.missingEnv).toContain(missing);
    }
  });
});

describe('sessions', () => {
  it('signing out ends every copy of the session, and signing in again works', async () => {
    const b = browser();
    await b.signIn(up, alice);
    const copy = browser();
    copy.jar = new Map(b.jar);
    expect((await stateOf(copy)).me?.xHandle).toBe('alice_trench');
    expect((await b.request('POST', '/api/auth/logout', {})).status).toBe(204);
    expect(b.jar.has('wl_session')).toBe(false);
    expect((await stateOf(copy)).me).toBeNull();
    expect((await copy.json('PUT', '/api/me/email', { email: 'a@example.com' })).status).toBe(401);
    await b.signIn(up, alice);
    expect((await stateOf(b)).me?.xHandle).toBe('alice_trench');
    expect((await stateOf(copy)).me).toBeNull();
  });

  it('a session names one X account: a row that now holds someone else refuses it', async () => {
    const b = browser();
    await b.signIn(up, alice);
    const row = await db.prepare('SELECT id FROM entrants').first<{ id: number }>();
    await db.prepare('DELETE FROM entrants').run();
    await db
      .prepare(
        `INSERT INTO entrants (id, x_user_id, x_handle, joined_at, seen_at) VALUES (?, '9999', 'mallory', 1, 1)`,
      )
      .bind(row?.id)
      .run();
    expect((await stateOf(b)).me).toBeNull();
  });

  it('refuses session tokens of the old format', async () => {
    const b = browser();
    await b.signIn(up, alice);
    const row = await db.prepare('SELECT id FROM entrants').first<{ id: number }>();
    const old = await signToken({ v: 1, id: row?.id, exp: clock + 86_400_000 }, SECRET, 'session');
    b.jar.set('wl_session', old);
    expect((await stateOf(b)).me).toBeNull();
  });
});

describe('email and deletion', () => {
  it('stores a normalized email, removes it with null, refuses junk', async () => {
    const b = browser();
    await b.signIn(up, alice);
    const bad = await b.json<WaitlistErrorBody>('PUT', '/api/me/email', { email: 'not-an-email' });
    expect(bad.body.error.reason).toBe('BAD_EMAIL');
    const ok = await b.json<WaitlistMe>('PUT', '/api/me/email', { email: '  Alice@Example.COM ' });
    expect(ok.body.email).toBe('Alice@example.com');
    const cleared = await b.json<WaitlistMe>('PUT', '/api/me/email', { email: null });
    expect(cleared.body.email).toBeNull();
  });

  it('deletes the entry and ends the session', async () => {
    const b = browser();
    await b.signIn(up, alice);
    await b.json('PUT', '/api/me/email', { email: 'a@example.com' });
    expect((await b.request('POST', '/api/me/delete', {})).status).toBe(400);
    const del = await b.request('POST', '/api/me/delete', { confirm: true });
    expect(del.status).toBe(204);
    expect(b.jar.has('wl_session')).toBe(false);
    const s = await stateOf(b);
    expect(s.me).toBeNull();
    expect(s.total).toBe(0);
    const n = await db.prepare('SELECT COUNT(*) AS n FROM entrants').first<{ n: number }>();
    expect(n?.n).toBe(0);
  });
});
