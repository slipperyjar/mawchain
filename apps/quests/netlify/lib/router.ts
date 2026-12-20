/**
 * `/api/*` of the quests app (02 §3.2) as one Web-standard handler: Netlify Functions call it with
 * the platform Request, the local dev server and the tests with their own. The session is the
 * ecosystem cookie `degen_session` (02 §6), checked here with the API's SESSION_SECRET.
 */
import { originChecker } from '@degen/service-shared/origin';
import { readCookie, SESSION_COOKIE, verifySession } from '@degen/service-shared/session-cookie';
import { badgeMeta, badgeSvg } from './art.ts';
import { chainBadgeBase, claimBadge, listBadges, type BadgeRow } from './badges.ts';
import {
  checkIn,
  getLeaderboard,
  getReferrals,
  getState,
  ipKey,
  joinCampaign,
  openQuest,
  verifyQuest,
  type Caller,
  type Deps,
} from './core.ts';
import { connect } from './db.ts';
import { missingBadges, missingCore, readEnv, type QuestsEnv } from './env.ts';
import { checkCsrf, errorResponse, json, notConfigured, notFound, readJson } from './http.ts';
import { createIndexer, type Indexer } from './indexer.ts';
import { createMinter, type Minter } from './minter.ts';

export interface RouterDeps extends Deps {
  isAllowedOrigin: (origin: string) => boolean;
  minter: () => Minter;
}

/** Deps from the process env; null pieces stay unusable until their variables are set. */
export function depsFromEnv(
  env: QuestsEnv = readEnv(),
  over: Partial<RouterDeps> = {},
): RouterDeps {
  let minter: Minter | null = null;
  const unusable = new Proxy({} as Indexer, {
    get: () => () => Promise.reject(notConfigured('The indexer link', ['INTERNAL_TOKEN'])),
  });
  return {
    env,
    sql: env.dbUrl ? connect(env.dbUrl) : (null as never),
    indexer: env.internalToken
      ? createIndexer({ baseUrl: env.indexerUrl, token: env.internalToken })
      : unusable,
    now: Date.now,
    log: (m) => console.error(m),
    isAllowedOrigin: originChecker({ env: env.env, allowedOrigins: env.allowedOrigins }),
    minter: () => (minter ??= createMinter(env)),
    ...over,
  };
}

/**
 * The session address, or null. A valid cookie is also checked against the API's sign-out list
 * (the functions have no access to its Redis): a signed-out cookie is no session here either. When
 * the API cannot answer, reads go on signed out and writes fail.
 */
async function sessionAddress(req: Request, d: RouterDeps): Promise<string | null> {
  const secret = d.env.sessionSecret;
  if (!secret) return null;
  const value = readCookie(req.headers.get('cookie') ?? undefined, SESSION_COOKIE);
  if (!value) return null;
  const s = verifySession(value, secret, d.now());
  if (!s) return null;
  try {
    return (await d.indexer.revoked(s.sig)) ? null : s.addr;
  } catch (e) {
    if (req.method !== 'GET') throw e;
    d.log(
      `session check failed, serving signed out: ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
}

const PUBLIC_CACHE = { 'cache-control': 'public, max-age=300' };

async function badgeRow(d: RouterDeps, id: string): Promise<BadgeRow> {
  if (!/^[a-z0-9-]{1,48}$/.test(id)) throw notFound('No such badge.');
  const [b] = await d.sql<BadgeRow[]>`
    select id, season_id, collection, symbol, title, description, criteria, sort
      from badges where id = ${id}`;
  if (!b) throw notFound('No such badge.');
  return b;
}

export async function handle(req: Request, ctx: { ip: string }, d: RouterDeps): Promise<Response> {
  try {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '');
    const m = req.method;

    if (m === 'GET' && path === '/api/health') {
      const missing = missingBadges(d.env);
      return json(missing.length ? 503 : 200, { ok: missing.length === 0, missingEnv: missing });
    }
    const missing = missingCore(d.env);
    if (missing.length) throw notConfigured('Quests', missing);

    // badge art and metadata: public, cacheable, read by wallets and the indexer. The collection's
    // token_uri is `base_uri + id + ".json"` (01 §10): every badge NFT carries the same metadata.
    const art = /^\/api\/badges\/([^/]+)\/(image\.svg|meta\.json|[0-9]{1,20}\.json)$/.exec(path);
    if (m === 'GET' && art?.[1]) {
      const b = await badgeRow(d, art[1]);
      if (art[2] === 'image.svg')
        return new Response(badgeSvg(b), {
          headers: {
            ...PUBLIC_CACHE,
            'content-type': 'image/svg+xml',
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
          },
        });
      return json(
        200,
        badgeMeta(b, `${chainBadgeBase(d.env.env)}/${b.id}/image.svg`),
        PUBLIC_CACHE,
      );
    }

    checkCsrf(req, d.isAllowedOrigin);
    const caller: Caller = {
      address: await sessionAddress(req, d),
      ipKey: ipKey(ctx.ip, d.env.sessionSecret ?? ''),
    };

    if (m === 'GET' && path === '/api/state') return json(200, await getState(d, caller));
    if (m === 'GET' && path === '/api/leaderboard')
      return json(200, await getLeaderboard(d, caller, url.searchParams.get('limit')));
    if (m === 'GET' && path === '/api/referrals') return json(200, await getReferrals(d, caller));
    if (m === 'GET' && path === '/api/badges') return json(200, await listBadges(d, caller));

    if (m === 'POST') {
      const body = await readJson(req);
      if (path === '/api/profile') return json(200, await joinCampaign(d, caller, body));
      if (path === '/api/daily') return json(200, await checkIn(d, caller));
      const q = /^\/api\/quests\/([^/]+)\/(open|verify)$/.exec(path);
      if (q?.[1] && q[2] === 'open') return json(200, await openQuest(d, caller, q[1]));
      if (q?.[1] && q[2] === 'verify') return json(200, await verifyQuest(d, caller, q[1], body));
      const b = /^\/api\/badges\/([^/]+)\/claim$/.exec(path);
      if (b?.[1]) return json(200, await claimBadge(d, caller, b[1], d.minter));
    }
    throw notFound();
  } catch (e) {
    return errorResponse(e, d.log);
  }
}
