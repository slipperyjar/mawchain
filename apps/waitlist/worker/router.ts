/**
 * `/api/*` of the waitlist Worker (02 §3.3): X sign-in, the line, the caller's picture for the
 * share card, the launch-day email and deletion. Who is in line and at which spot is decided here
 * and in D1.
 */
import type { WaitlistState, WaitlistXResult } from '@degen/types';
import { base64url, ipHash, pkceChallenge, randomBytes, signToken, verifyToken } from './crypto.ts';
import { readConfig, type Config, type D1Database, type Env } from './env.ts';
import {
  ApiError,
  badRequest,
  closed,
  cookie,
  errorResponse,
  forbidden,
  json,
  noContent,
  notConfigured,
  notFound,
  readCookie,
  readJson,
  redirect,
  unauthorized,
} from './http.ts';
import {
  deleteEntrant,
  endSessions,
  entrantByX,
  getEntrant,
  hit,
  lineTotal,
  meView,
  normalizeEmail,
  setEmail,
  signIn,
  WAITLIST_PATH,
  type EntrantRow,
} from './store.ts';
import { verifyTurnstile } from './turnstile.ts';
import { authorizeUrl, fetchAvatar, fetchXUser, type FetchLike } from './x.ts';

export const SESSION_COOKIE = 'wl_session';
export const OAUTH_COOKIE = 'wl_x_oauth';
const SESSION_TTL_MS = 30 * 86_400_000;
const OAUTH_TTL_MS = 10 * 60_000;
const OAUTH_PATH = '/api/auth/x';

export interface Deps {
  fetch: FetchLike;
  now: () => number;
  /** chain.json brand override for tests */
  brand?: { x: string };
}

const defaultDeps: Deps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
};

/**
 * v2: bound to the X account (`x`) and the session epoch (`ep`), so a token never outlives a
 * sign-out or names somebody else's row. v1 tokens (id only) are no longer accepted.
 */
interface SessionPayload {
  v: 2;
  id: number;
  x: string;
  ep: number;
  exp: number;
}

interface OAuthPayload {
  state: string;
  verifier: string;
  exp: number;
}

interface Ctx {
  req: Request;
  url: URL;
  cfg: Config;
  deps: Deps;
  now: number;
}

const secure = (cfg: Config) => cfg.siteUrl.startsWith('https://');

function sessionCookie(cfg: Config, value: string, maxAgeSec: number): string {
  return cookie(SESSION_COOKIE, value, { maxAgeSec, secure: secure(cfg) });
}

function requireDb(cfg: Config, env: Env): D1Database {
  if (!env.DB) throw notConfigured(cfg.missing);
  return env.DB;
}

async function session(ctx: Ctx, db: D1Database): Promise<EntrantRow | null> {
  if (ctx.cfg.sessionSecret.length < 32) return null;
  const p = await verifyToken<SessionPayload>(
    readCookie(ctx.req, SESSION_COOKIE),
    ctx.cfg.sessionSecret,
    'session',
  );
  if (
    !p ||
    p.v !== 2 ||
    typeof p.id !== 'number' ||
    typeof p.x !== 'string' ||
    typeof p.ep !== 'number' ||
    typeof p.exp !== 'number' ||
    p.exp <= ctx.now
  ) {
    return null;
  }
  const e = await getEntrant(db, p.id);
  if (!e || e.x_user_id !== p.x || e.session_epoch !== p.ep) return null;
  return e;
}

function sessionToken(ctx: Ctx, e: EntrantRow): Promise<string> {
  const payload: SessionPayload = {
    v: 2,
    id: e.id,
    x: e.x_user_id,
    ep: e.session_epoch,
    exp: ctx.now + SESSION_TTL_MS,
  };
  return signToken(payload, ctx.cfg.sessionSecret, 'session');
}

async function requireSession(ctx: Ctx, db: D1Database): Promise<EntrantRow> {
  const e = await session(ctx, db);
  if (!e) throw unauthorized();
  if (e.status === 'banned') throw forbidden('This entry is held for review.', 'REVIEW');
  return e;
}

const clientIp = (req: Request) => req.headers.get('cf-connecting-ip');

async function limitByIp(ctx: Ctx, db: D1Database, name: string, max: number, windowMs: number) {
  const ip = clientIp(ctx.req) ?? 'unknown';
  await hit(db, `${name}:ip:${await ipHash(ip, ctx.cfg.sessionSecret)}`, max, windowMs, ctx.now);
}

// ------------------------------------------------------------------------------------- routes

async function state(ctx: Ctx, env: Env): Promise<Response> {
  const { cfg } = ctx;
  const base: WaitlistState = {
    open: cfg.open,
    total: 0,
    xHandle: cfg.xHandle,
    turnstileSiteKey: cfg.turnstileSiteKey,
    me: null,
    now: ctx.now,
  };
  if (!env.DB) return json(base);
  const db = env.DB;
  const e = await session(ctx, db);
  const [total, me] = await Promise.all([lineTotal(db), e ? meView(db, e) : null]);
  return json({ ...base, total, me });
}

/** A fresh OAuth state and PKCE verifier: the X authorize URL and the signed cookie that holds them. */
async function beginX(ctx: Ctx): Promise<{ url: string; cookie: string }> {
  const { cfg } = ctx;
  const payload: OAuthPayload = {
    state: base64url(randomBytes(24)),
    verifier: base64url(randomBytes(48)),
    exp: ctx.now + OAUTH_TTL_MS,
  };
  const token = await signToken(payload, cfg.sessionSecret, 'x-oauth');
  const url = authorizeUrl(
    { clientId: cfg.xClientId, clientSecret: cfg.xClientSecret },
    `${cfg.siteUrl}${OAUTH_PATH}/callback`,
    payload.state,
    await pkceChallenge(payload.verifier),
  );
  return {
    url,
    cookie: cookie(OAUTH_COOKIE, token, {
      maxAgeSec: OAUTH_TTL_MS / 1000,
      path: OAUTH_PATH,
      secure: secure(cfg),
    }),
  };
}

/** `POST /auth/x/start`: the sign-in start that carries a Turnstile token; answers the X URL. */
async function startX(ctx: Ctx, env: Env): Promise<Response> {
  const { cfg } = ctx;
  const body = await readJson(ctx.req, cfg.siteUrl);
  if (cfg.missing.length > 0) throw notConfigured(cfg.missing);
  if (cfg.paused) throw closed();
  const db = requireDb(cfg, env);
  await limitByIp(ctx, db, 'start', 10, 10 * 60_000);
  if (cfg.turnstileSecret) {
    await verifyTurnstile(
      ctx.deps.fetch,
      cfg.turnstileSecret,
      body.turnstileToken,
      clientIp(ctx.req),
      new URL(cfg.siteUrl).hostname,
    );
  }
  const { url, cookie: oauth } = await beginX(ctx);
  return json({ url }, { cookies: [oauth] });
}

/**
 * A top-level navigation that started on the site itself or was typed in, by the Fetch Metadata
 * headers. Browsers that send none of them pass: there is nothing to tell them apart by.
 */
function siteNavigation(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site');
  const mode = req.headers.get('sec-fetch-mode');
  const dest = req.headers.get('sec-fetch-dest');
  if (mode !== null && mode !== 'navigate') return false;
  if (dest !== null && dest !== 'document') return false;
  return site === null || site === 'same-origin' || site === 'none';
}

/**
 * `GET /auth/x/start`: the direct sign-in. A tap on "Continue with X" navigates here and the
 * Worker answers with X's consent screen, one hop, no script in between. It starts the flow only
 * for a navigation from the site's own origin; a link from another site, an embed or another host
 * of this Worker lands on the waitlist panel instead. With Turnstile on, the panel solves the
 * captcha and uses `POST /auth/x/start`.
 */
async function startXDirect(ctx: Ctx, env: Env): Promise<Response> {
  const { cfg } = ctx;
  const panel = (x?: WaitlistXResult) =>
    redirect(`${cfg.siteUrl}${WAITLIST_PATH}${x ? `?x=${x}` : ''}#enlist`);
  if (ctx.url.origin !== cfg.siteUrl || !siteNavigation(ctx.req)) return panel();
  if (cfg.missing.length > 0 || !env.DB || cfg.paused) return panel('closed');
  if (cfg.turnstileSecret) return panel();
  try {
    await limitByIp(ctx, env.DB, 'start', 10, 10 * 60_000);
  } catch (e) {
    if (e instanceof ApiError && e.status === 429) return panel('limited');
    throw e;
  }
  const { url, cookie: oauth } = await beginX(ctx);
  return redirect(url, [oauth]);
}

async function callbackX(ctx: Ctx, env: Env): Promise<Response> {
  const { cfg } = ctx;
  const clearOAuth = cookie(OAUTH_COOKIE, '', {
    maxAgeSec: 0,
    path: OAUTH_PATH,
    secure: secure(cfg),
  });
  const back = (x: WaitlistXResult, cookies: string[] = []) =>
    redirect(`${cfg.siteUrl}${WAITLIST_PATH}?x=${x}#enlist`, [clearOAuth, ...cookies]);
  if (cfg.missing.length > 0 || !env.DB) return back('failed');
  const db = env.DB;
  try {
    await limitByIp(ctx, db, 'callback', 20, 10 * 60_000);
  } catch (e) {
    return back(e instanceof ApiError && e.status === 429 ? 'limited' : 'failed');
  }
  const q = ctx.url.searchParams;
  const st = await verifyToken<OAuthPayload>(
    readCookie(ctx.req, OAUTH_COOKIE),
    cfg.sessionSecret,
    'x-oauth',
  );
  if (q.get('error')) return back(q.get('error') === 'access_denied' ? 'denied' : 'failed');
  if (!st || st.exp <= ctx.now || !q.get('state') || q.get('state') !== st.state) {
    return back('expired');
  }
  const code = q.get('code');
  if (!code || code.length > 1024) return back('failed');
  try {
    const x = await fetchXUser(
      ctx.deps.fetch,
      { clientId: cfg.xClientId, clientSecret: cfg.xClientSecret },
      code,
      st.verifier,
      `${cfg.siteUrl}${OAUTH_PATH}/callback`,
    );
    if (cfg.paused && !(await entrantByX(db, x.id))) return back('closed');
    const { entrant } = await signIn(db, x, ctx.now);
    const token = await sessionToken(ctx, entrant);
    return back('linked', [sessionCookie(cfg, token, SESSION_TTL_MS / 1000)]);
  } catch (err) {
    console.warn('x sign-in failed', err instanceof Error ? err.message : String(err));
    return back('failed');
  }
}

/** Signs out everywhere: the epoch moves on, so every copy of every session token stops working. */
async function logout(ctx: Ctx, env: Env): Promise<Response> {
  await readJson(ctx.req, ctx.cfg.siteUrl);
  const e = env.DB ? await session(ctx, env.DB) : null;
  if (e && env.DB) await endSessions(env.DB, e.id);
  return noContent([sessionCookie(ctx.cfg, '', 0)]);
}

async function avatar(ctx: Ctx, env: Env): Promise<Response> {
  const db = requireDb(ctx.cfg, env);
  const e = await requireSession(ctx, db);
  await hit(db, `avatar:e:${e.id}`, 30, 10 * 60_000, ctx.now);
  const pic = e.x_avatar ? await fetchAvatar(ctx.deps.fetch, e.x_avatar) : null;
  if (!pic) throw notFound('No X picture on file.', 'NO_AVATAR');
  return new Response(pic.bytes, {
    status: 200,
    headers: {
      'content-type': pic.type,
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
      'cross-origin-resource-policy': 'same-origin',
    },
  });
}

async function email(ctx: Ctx, env: Env): Promise<Response> {
  const body = await readJson(ctx.req, ctx.cfg.siteUrl);
  const db = requireDb(ctx.cfg, env);
  const e = await requireSession(ctx, db);
  await hit(db, `email:e:${e.id}`, 10, 10 * 60_000, ctx.now);
  let value: string | null = null;
  if (body.email !== null) {
    if (typeof body.email !== 'string')
      throw badRequest('Send {"email": "you@example.com"} or null.', 'BAD_EMAIL');
    value = normalizeEmail(body.email);
    if (!value) throw badRequest('That does not look like an email address.', 'BAD_EMAIL');
  }
  await setEmail(db, e.id, value);
  return json(await meView(db, { ...e, email: value }));
}

async function remove(ctx: Ctx, env: Env): Promise<Response> {
  const body = await readJson(ctx.req, ctx.cfg.siteUrl);
  if (body.confirm !== true) throw badRequest('Send {"confirm": true} to delete your entry.');
  const db = requireDb(ctx.cfg, env);
  const e = await session(ctx, db);
  if (!e) throw unauthorized();
  await deleteEntrant(db, e.id);
  return noContent([sessionCookie(ctx.cfg, '', 0)]);
}

function health(cfg: Config): Response {
  const ok = cfg.missing.length === 0;
  return json({ ok, missingEnv: cfg.missing }, { status: ok ? 200 : 503 });
}

// ------------------------------------------------------------------------------------- entry

export async function handleApi(
  req: Request,
  env: Env,
  deps: Deps = defaultDeps,
): Promise<Response> {
  const url = new URL(req.url);
  const cfg = readConfig(env, deps.brand);
  const ctx: Ctx = { req, url, cfg, deps, now: deps.now() };
  const path = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  try {
    if (m === 'GET' && path === '/api/state') return await state(ctx, env);
    if (m === 'GET' && path === '/api/health') return health(cfg);
    if (m === 'GET' && path === '/api/auth/x/start') return await startXDirect(ctx, env);
    if (m === 'POST' && path === '/api/auth/x/start') return await startX(ctx, env);
    if (m === 'GET' && path === '/api/auth/x/callback') return await callbackX(ctx, env);
    if (m === 'POST' && path === '/api/auth/logout') return await logout(ctx, env);
    if (m === 'GET' && path === '/api/me/avatar') return await avatar(ctx, env);
    if (m === 'PUT' && path === '/api/me/email') return await email(ctx, env);
    if (m === 'POST' && path === '/api/me/delete') return await remove(ctx, env);
    throw notFound();
  } catch (e) {
    if (e instanceof ApiError) return errorResponse(e);
    console.error('waitlist api error', e instanceof Error ? (e.stack ?? e.message) : String(e));
    return errorResponse(new ApiError(500, 'INTERNAL', 'Something broke on our side. Try again.'));
  }
}
