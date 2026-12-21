/**
 * Worker test harness: a real D1 (workerd through wrangler's `getPlatformProxy`) with the migrations
 * applied, a fake X / Turnstile `fetch`, a movable clock and a cookie jar, so the API runs end to end
 * in Node exactly as the Worker would.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import { migrate, splitSql } from '../../tools/d1.ts';
import type { D1Database, Env } from '../../worker/env.ts';
import { handleApi, type Deps } from '../../worker/router.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
export const SITE = 'https://waitlist.test.example';
export const SECRET = 'test-secret-test-secret-test-secret-0123456789';

export { migrate, splitSql };

export async function platform() {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(root, 'wrangler.jsonc'),
    persist: false,
  });
  await migrate(proxy.env.DB);
  return proxy;
}

export interface FakeXUser {
  id: string;
  username: string;
  name?: string;
  created_at?: string;
  followers?: number;
  /** `profile_image_url` as X returns it; omitted = none */
  image?: string;
}

/** Fake upstreams: X OAuth (one code per user), users/me, revoke, X pictures, Turnstile. */
export function fakeUpstreams() {
  const codes = new Map<string, FakeXUser>();
  /** pbs.twimg.com URL → bytes and content type */
  const images = new Map<string, { bytes: Uint8Array; type: string; redirectTo?: string }>();
  const tokens = new Map<string, FakeXUser>();
  const calls: string[] = [];
  let lastToken = '';
  let turnstileOk = true;
  let turnstileHost = new URL(SITE).hostname;
  const fetchFn: Deps['fetch'] = async (input, init) => {
    // workerd refuses `redirect: 'error'` unless the fetch_redirect_error flag is on; so does the fake
    if (init?.redirect !== undefined && init.redirect !== 'follow' && init.redirect !== 'manual') {
      throw new TypeError('Invalid redirect value. Use "follow" or "manual".');
    }
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url.split('?')[0]}`);
    if (url === 'https://api.x.com/2/oauth2/token') {
      const form = new URLSearchParams(String(init?.body));
      const user = codes.get(form.get('code') ?? '');
      if (!user) return new Response('{"error":"invalid_request"}', { status: 400 });
      lastToken = `tok-${user.id}-${tokens.size}`;
      tokens.set(lastToken, user);
      return Response.json({ access_token: lastToken, token_type: 'bearer' });
    }
    if (url.startsWith('https://api.x.com/2/users/me')) {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      const user = tokens.get(auth.replace(/^Bearer /, ''));
      if (!user) return new Response('{}', { status: 401 });
      return Response.json({
        data: {
          id: user.id,
          username: user.username,
          name: user.name ?? user.username,
          created_at: user.created_at ?? '2020-01-01T00:00:00.000Z',
          public_metrics: { followers_count: user.followers ?? 100 },
          ...(user.image ? { profile_image_url: user.image } : {}),
        },
      });
    }
    if (url.startsWith('https://pbs.twimg.com/')) {
      const img = images.get(url);
      if (img?.redirectTo) {
        // what workerd hands back with redirect: 'manual'; 'follow' would go on to the target
        if (init?.redirect === 'manual') {
          return new Response(null, { status: 302, headers: { location: img.redirectTo } });
        }
        return fetchFn(img.redirectTo, init);
      }
      return img
        ? new Response(new Uint8Array(img.bytes), { headers: { 'content-type': img.type } })
        : new Response('not found', { status: 404 });
    }
    if (url === 'https://api.x.com/2/oauth2/revoke') return Response.json({ revoked: true });
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      return Response.json(
        turnstileOk
          ? { success: true, hostname: turnstileHost, 'error-codes': [] }
          : { success: false, 'error-codes': ['invalid-input-response'] },
      );
    }
    return new Response('unexpected upstream', { status: 599 });
  };
  return {
    fetch: fetchFn,
    calls,
    codes,
    images,
    get lastToken() {
      return lastToken;
    },
    setTurnstile(ok: boolean) {
      turnstileOk = ok;
    },
    /** The page hostname Turnstile reports the token was solved on. */
    setTurnstileHost(host: string) {
      turnstileHost = host;
    },
  };
}

export type Upstreams = ReturnType<typeof fakeUpstreams>;

/** A browser: a cookie jar on the site origin, JSON helpers, the OAuth round trip. */
export class Browser {
  jar = new Map<string, string>();
  constructor(
    private readonly env: Env,
    private readonly deps: Deps,
    private readonly ip = '203.0.113.7',
  ) {}

  private store(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair?.indexOf('=') ?? -1;
      if (!pair || i < 0) continue;
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      if (/Max-Age=0/i.test(c) || value === '') this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }

  async request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const h: Record<string, string> = { 'cf-connecting-ip': this.ip, ...headers };
    if (this.jar.size) h.cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) {
      h['content-type'] ??= 'application/json';
      h.origin ??= SITE;
    }
    const res = await handleApi(
      new Request(`${SITE}${path}`, {
        method,
        headers: h,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
      }),
      this.env,
      this.deps,
    );
    this.store(res);
    return res;
  }

  async json<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: T }> {
    const res = await this.request(method, path, body);
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  }

  /** Start → (user approves on X) → callback. Returns the final redirect Location. */
  async signIn(
    up: Upstreams,
    user: FakeXUser,
    opts: { turnstileToken?: string } = {},
  ): Promise<string> {
    const start = await this.json<{ url: string }>('POST', '/api/auth/x/start', opts);
    if (start.status !== 200) throw new Error(`start failed: ${JSON.stringify(start.body)}`);
    const state = new URL(start.body.url).searchParams.get('state') ?? '';
    const code = `code-${user.id}-${Math.random().toString(36).slice(2)}`;
    up.codes.set(code, user);
    const cb = await this.request('GET', `/api/auth/x/callback?state=${state}&code=${code}`);
    return cb.headers.get('location') ?? '';
  }
}

export function baseEnv(db: D1Database, extra: Partial<Env> = {}): Env {
  return {
    DB: db,
    DEGEN_ENV: 'testnet',
    SITE_URL: SITE,
    X_CLIENT_ID: 'client-id',
    X_CLIENT_SECRET: 'client-secret',
    SESSION_SECRET: SECRET,
    ...extra,
  };
}

export const BRAND_TEST = { x: 'https://x.com/trenchtest' };
