/**
 * Sign-in without a transaction (02 §6): nonce → ADR-036 signature → HMAC session cookie, plus X
 * linking with a manual OAuth 2.0 + PKCE flow. The X access token is used once for `users/me`,
 * revoked and never stored. One X account can be linked to one address only.
 *
 * X endpoints follow the public X docs (docs.x.com, OAuth 2.0 user access token) — UNVERIFIED
 * against a live X app from this repo; services/api/SETUP.md has the Developer Portal steps.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { buildSignInMessage, verifyAdr036 } from '@degen/sdk/auth';
import type * as T from '@degen/types';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { ApiError, badRequest, notConfigured, unauthorized } from '../errors.ts';
import { getSession, requireSession, zAccount } from '../guards.ts';
import { hit } from '../rate-limit.ts';
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  readCookie,
  revoke,
  sessionCookie,
  signSession,
} from '../session.ts';

export const NONCE_TTL_MS = 5 * 60_000;
export const X_AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize';
export const X_TOKEN_URL = 'https://api.x.com/2/oauth2/token';
export const X_REVOKE_URL = 'https://api.x.com/2/oauth2/revoke';
export const X_ME_URL = 'https://api.x.com/2/users/me?user.fields=created_at,public_metrics';
export const X_SCOPES = 'users.read tweet.read';
const X_COOKIE = 'degen_x_oauth';
const X_COOKIE_TTL_S = 600;
const X_TIMEOUT_MS = 8_000;

const AUTH_LIMITS = [{ windowMs: 60_000, max: 30 }];

/** Session DTO of an address (primary name and linked X handle are read fresh). */
export async function sessionOf(d: Deps, address: string, expiresAt: number): Promise<T.Session> {
  const [r] = await d.sql<Array<{ name: string | null; handle: string | null }>>`
    select primary_name(${address}) as name, (select handle from x_links where address = ${address}) as handle`;
  return { address, name: r?.name ?? null, x: r?.handle ? { handle: r.handle } : null, expiresAt };
}

/** Host the user sees (`Domain:` line of the message): the Origin's host, else the Host header. */
function signInHost(req: FastifyRequest): string {
  const origin = req.headers.origin;
  if (origin) {
    try {
      return new URL(origin).host;
    } catch {
      throw badRequest('bad Origin header');
    }
  }
  return (req.headers.host ?? 'localhost').toLowerCase();
}

// ------------------------------------------------------------------ X OAuth state cookie

interface XState {
  state: string;
  verifier: string;
  addr: string;
  ret: string;
  exp: number;
}

export function signXState(s: XState, secret: string): string {
  const payload = Buffer.from(JSON.stringify(s)).toString('base64url');
  const sig = createHmac('sha256', `x-oauth:${secret}`).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyXState(
  value: string | null,
  secret: string,
  now = Date.now(),
): XState | null {
  if (!value) return null;
  const [payload, sig, extra] = value.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const want = createHmac('sha256', `x-oauth:${secret}`).update(payload).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as XState;
    if (
      typeof s.state !== 'string' ||
      typeof s.verifier !== 'string' ||
      typeof s.addr !== 'string' ||
      typeof s.ret !== 'string'
    )
      return null;
    return s.exp > now ? s : null;
  } catch {
    return null;
  }
}

export const pkceChallenge = (verifier: string) =>
  createHash('sha256').update(verifier).digest('base64url');

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function authRoutes(app: App, d: Deps): Promise<void> {
  const { sql } = d;

  app.post(
    '/auth/nonce',
    {
      schema: {
        tags: ['auth'],
        body: z.object({ address: zAccount }),
        response: { 200: z.object({ nonce: z.string(), message: z.string() }) },
      },
    },
    async (req) => {
      if (!d.env.sessionSecret) throw notConfigured('Sign-in', ['SESSION_SECRET']);
      await hit(d.redis, 'auth', req.ip, AUTH_LIMITS);
      const nonce = randomBytes(16).toString('base64url');
      const message = buildSignInMessage({
        host: signInHost(req),
        address: req.body.address,
        nonce,
        issued: new Date().toISOString(),
      });
      await sql`
        insert into auth_nonces (nonce, address, message, expires_at)
        values (${nonce}, ${req.body.address}, ${message}, ${new Date(Date.now() + NONCE_TTL_MS)})`;
      return { nonce, message };
    },
  );

  app.post(
    '/auth/verify',
    {
      schema: {
        tags: ['auth'],
        body: z.object({
          address: zAccount,
          pubKey: z.string().max(128),
          signatureBase64: z.string().max(256),
          nonce: z.string().min(8).max(128),
        }),
        response: { 200: S.SessionSchema },
      },
    },
    async (req, reply) => {
      const secret = d.env.sessionSecret;
      if (!secret) throw notConfigured('Sign-in', ['SESSION_SECRET']);
      await hit(d.redis, 'auth', req.ip, AUTH_LIMITS);
      // one-time: the row is gone whether the signature checks out or not
      const [n] = await sql<Array<{ address: string; message: string; expires_at: Date }>>`
        delete from auth_nonces where nonce = ${req.body.nonce} returning address, message, expires_at`;
      if (!n || n.expires_at.getTime() < Date.now() || n.address !== req.body.address)
        throw unauthorized('nonce is unknown, used or expired');
      const ok = verifyAdr036({
        address: req.body.address,
        pubKey: req.body.pubKey,
        signatureBase64: req.body.signatureBase64,
        data: n.message,
      });
      if (!ok) throw unauthorized('signature does not match');
      const exp = Date.now() + SESSION_TTL_MS;
      reply.header(
        'set-cookie',
        sessionCookie(
          d.env,
          signSession({ addr: req.body.address, exp }, secret),
          SESSION_TTL_MS / 1000,
        ),
      );
      (req as FastifyRequest & { authed?: boolean }).authed = true;
      return sessionOf(d, req.body.address, exp);
    },
  );

  app.get(
    '/auth/me',
    { schema: { tags: ['auth'], security: [{ session: [] }], response: { 200: S.SessionSchema } } },
    async (req) => {
      const s = await requireSession(d, req);
      return sessionOf(d, s.addr, s.exp);
    },
  );

  app.post(
    '/auth/logout',
    { schema: { tags: ['auth'], response: { 204: z.null() } } },
    async (req, reply) => {
      const s = await getSession(d, req);
      if (s) await revoke(d.redis, s.sig, s.exp);
      return reply
        .code(204)
        .header('set-cookie', sessionCookie(d.env, '', 0))
        .send(null);
    },
  );

  // ---------------------------------------------------------------- X linking

  const redirectUri = `${d.env.publicUrl}/v1/auth/x/callback`;
  const xCookie = (value: string, maxAge: number) => {
    const attrs = [
      `${X_COOKIE}=${value}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/v1/auth/x',
      `Max-Age=${maxAge}`,
    ];
    if (d.env.env !== 'local') attrs.push('Secure');
    return attrs.join('; ');
  };
  /** Where to send the user back: an allowed-origin URL from `?return=` or the Referer, else the site. */
  const returnTo = (req: FastifyRequest, explicit?: string): string => {
    for (const candidate of [explicit, req.headers.referer]) {
      if (!candidate) continue;
      try {
        const u = new URL(candidate);
        if (d.isAllowedOrigin(u.origin)) return u.toString();
      } catch {
        // not a URL: ignore
      }
    }
    return `${d.env.siteUrl}/`;
  };
  const back = (reply: FastifyReply, ret: string, result: 'linked' | 'error', reason?: string) => {
    const u = new URL(ret);
    u.searchParams.set('x', result);
    if (reason) u.searchParams.set('reason', reason);
    return reply.header('cache-control', 'no-store').redirect(u.toString(), 302);
  };

  app.get(
    '/auth/x/start',
    {
      schema: {
        tags: ['auth'],
        security: [{ session: [] }],
        description:
          'Redirects to X (OAuth 2.0 + PKCE). Back on `return` (or the Referer) with `?x=linked` or `?x=error&reason=…`.',
        querystring: z.object({ return: z.string().max(2048).optional() }),
      },
    },
    async (req, reply) => {
      const ret = returnTo(req, req.query.return);
      const secret = d.env.sessionSecret;
      const s = await getSession(d, req);
      if (!secret || !d.env.xClientId) return back(reply, ret, 'error', 'not_configured');
      if (!s) return back(reply, ret, 'error', 'signin');
      const verifier = randomBytes(48).toString('base64url');
      const state = randomBytes(24).toString('base64url');
      const cookie = signXState(
        { state, verifier, addr: s.addr, ret, exp: Date.now() + X_COOKIE_TTL_S * 1000 },
        secret,
      );
      const u = new URL(X_AUTHORIZE_URL);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('client_id', d.env.xClientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('scope', X_SCOPES);
      u.searchParams.set('state', state);
      u.searchParams.set('code_challenge', pkceChallenge(verifier));
      u.searchParams.set('code_challenge_method', 'S256');
      return reply
        .header('set-cookie', xCookie(cookie, X_COOKIE_TTL_S))
        .header('cache-control', 'no-store')
        .redirect(u.toString(), 302);
    },
  );

  app.get(
    '/auth/x/callback',
    {
      schema: {
        tags: ['auth'],
        hide: true,
        querystring: z.object({
          code: z.string().max(1024).optional(),
          state: z.string().max(256).optional(),
          error: z.string().max(128).optional(),
        }),
      },
    },
    async (req, reply) => {
      const secret = d.env.sessionSecret;
      const st = secret ? verifyXState(readCookie(req.headers.cookie, X_COOKIE), secret) : null;
      reply.header('set-cookie', xCookie('', 0));
      const ret = st?.ret ?? `${d.env.siteUrl}/`;
      if (!st || !req.query.state || !safeEqual(st.state, req.query.state))
        return back(reply, ret, 'error', 'state');
      if (req.query.error || !req.query.code) return back(reply, ret, 'error', 'denied');
      const s = await getSession(d, req);
      if (!s || s.addr !== st.addr) return back(reply, ret, 'error', 'signin');
      try {
        const x = await xUser(d, req.query.code, st.verifier, redirectUri);
        const taken = await sql<
          Array<{ address: string }>
        >`select address from x_links where x_user_id = ${x.id} and address <> ${s.addr}`;
        if (taken.length > 0) return back(reply, ret, 'error', 'taken');
        await sql`
          insert into x_links (address, x_user_id, handle, x_created_at, followers)
          values (${s.addr}, ${x.id}, ${x.handle}, ${x.createdAt}, ${x.followers})
          on conflict (address) do update set x_user_id = excluded.x_user_id, handle = excluded.handle,
            x_created_at = excluded.x_created_at, followers = excluded.followers, linked_at = now()`;
        return back(reply, ret, 'linked');
      } catch (err) {
        if ((err as { code?: string }).code === '23505') return back(reply, ret, 'error', 'taken');
        d.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'x linking failed');
        return back(reply, ret, 'error', 'failed');
      }
    },
  );
}

interface XUser {
  id: string;
  handle: string;
  createdAt: Date | null;
  followers: number | null;
}

/** Code → token → users/me → revoke. The token never leaves this function. */
async function xUser(d: Deps, code: string, verifier: string, redirectUri: string): Promise<XUser> {
  const clientId = d.env.xClientId as string;
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  const form = new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  if (d.env.xClientSecret) {
    headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(d.env.xClientSecret)}`).toString('base64')}`;
  } else {
    form.set('client_id', clientId); // public client
  }
  const tr = await d.fetch(X_TOKEN_URL, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(X_TIMEOUT_MS),
  });
  if (!tr.ok) throw new ApiError(502, 'INTERNAL', `X token exchange failed (${tr.status})`);
  const token = ((await tr.json()) as { access_token?: unknown }).access_token;
  if (typeof token !== 'string' || !token)
    throw new ApiError(502, 'INTERNAL', 'X token exchange returned no token');
  try {
    const mr = await d.fetch(X_ME_URL, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(X_TIMEOUT_MS),
    });
    if (!mr.ok) throw new ApiError(502, 'INTERNAL', `X users/me failed (${mr.status})`);
    return parseXUser(await mr.json());
  } finally {
    const rf = new URLSearchParams({ token, token_type_hint: 'access_token' });
    if (!d.env.xClientSecret) rf.set('client_id', clientId);
    await d
      .fetch(X_REVOKE_URL, {
        method: 'POST',
        headers,
        body: rf,
        signal: AbortSignal.timeout(X_TIMEOUT_MS),
      })
      .catch(() => undefined);
  }
}

/** `users/me` body → the fields we keep. X usernames are 1–15 of [A-Za-z0-9_]. */
export function parseXUser(body: unknown): XUser {
  const u = (body as { data?: Record<string, unknown> } | null)?.data;
  const id = u?.id;
  const handle = u?.username;
  if (typeof id !== 'string' || !/^\d{1,25}$/.test(id)) throw new Error('X users/me: bad id');
  if (typeof handle !== 'string' || !/^[A-Za-z0-9_]{1,15}$/.test(handle))
    throw new Error('X users/me: bad username');
  const created = typeof u?.created_at === 'string' ? new Date(u.created_at) : null;
  const followers = (u?.public_metrics as { followers_count?: unknown } | undefined)
    ?.followers_count;
  return {
    id,
    handle,
    createdAt: created && !Number.isNaN(created.getTime()) ? created : null,
    followers:
      typeof followers === 'number' && Number.isInteger(followers) && followers >= 0
        ? Math.min(followers, 2_147_483_647)
        : null,
  };
}

export { SESSION_COOKIE };
