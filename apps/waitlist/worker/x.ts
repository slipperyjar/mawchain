/**
 * X (Twitter) for the waitlist: OAuth 2.0 authorization code with PKCE, `users/me` once, token
 * revocation, and the profile picture for the share card. Endpoints follow the public X docs (docs.x.com) and the
 * same flow as the API's X linking (services/api/src/routes/auth.ts). UNVERIFIED against a live X
 * app from this repo; SETUP.md has the Developer Portal steps and the pay-per-use costs.
 */
import { upstream } from './http.ts';

export const X_AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize';
export const X_TOKEN_URL = 'https://api.x.com/2/oauth2/token';
export const X_REVOKE_URL = 'https://api.x.com/2/oauth2/revoke';
export const X_ME_URL =
  'https://api.x.com/2/users/me?user.fields=created_at,public_metrics,name,username,profile_image_url';
/** `users.read` needs `tweet.read` alongside it (X docs, scopes). Nothing that can post. */
export const X_SCOPES = 'users.read tweet.read';
const X_TIMEOUT_MS = 8_000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface XClient {
  clientId: string;
  clientSecret: string | null;
}

export interface XUser {
  id: string;
  handle: string;
  name: string;
  createdAt: number | null;
  followers: number | null;
  /** `https://pbs.twimg.com/profile_images/…_400x400.…`, or null for none (default picture) */
  avatar: string | null;
}

export function authorizeUrl(
  client: XClient,
  redirectUri: string,
  state: string,
  challenge: string,
): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: redirectUri,
    scope: X_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return `${X_AUTHORIZE_URL}?${q.toString()}`;
}

function clientHeaders(client: XClient): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (client.clientSecret) {
    const raw = `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`;
    headers.authorization = `Basic ${btoa(raw)}`;
  }
  return headers;
}

/** Code → token → users/me → revoke. The token never leaves this function. */
export async function fetchXUser(
  fetchFn: FetchLike,
  client: XClient,
  code: string,
  verifier: string,
  redirectUri: string,
): Promise<XUser> {
  const headers = clientHeaders(client);
  const form = new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  if (!client.clientSecret) form.set('client_id', client.clientId); // public client
  const tr = await fetchFn(X_TOKEN_URL, {
    method: 'POST',
    headers,
    body: form.toString(),
    signal: AbortSignal.timeout(X_TIMEOUT_MS),
  });
  if (!tr.ok) throw upstream(`X token exchange failed (${tr.status}).`);
  const token = ((await tr.json()) as { access_token?: unknown }).access_token;
  if (typeof token !== 'string' || !token) throw upstream('X token exchange returned no token.');
  try {
    const mr = await fetchFn(X_ME_URL, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(X_TIMEOUT_MS),
    });
    if (!mr.ok) throw upstream(`X users/me failed (${mr.status}).`);
    return parseXUser(await mr.json());
  } finally {
    const rf = new URLSearchParams({ token, token_type_hint: 'access_token' });
    if (!client.clientSecret) rf.set('client_id', client.clientId);
    await fetchFn(X_REVOKE_URL, {
      method: 'POST',
      headers,
      body: rf.toString(),
      signal: AbortSignal.timeout(X_TIMEOUT_MS),
    }).catch(() => undefined);
  }
}

/** `users/me` body → the fields we keep. X usernames are 1–15 of [A-Za-z0-9_]. */
export function parseXUser(body: unknown): XUser {
  const u = (body as { data?: Record<string, unknown> } | null)?.data;
  const id = u?.id;
  const handle = u?.username;
  if (typeof id !== 'string' || !/^\d{1,25}$/.test(id)) throw upstream('X users/me: bad id.');
  if (typeof handle !== 'string' || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
    throw upstream('X users/me: bad username.');
  }
  const created = typeof u?.created_at === 'string' ? Date.parse(u.created_at) : Number.NaN;
  const followers = (u?.public_metrics as { followers_count?: unknown } | undefined)
    ?.followers_count;
  return {
    id,
    handle,
    name: typeof u?.name === 'string' ? u.name : '',
    createdAt: Number.isFinite(created) ? created : null,
    avatar: avatarUrl(u?.profile_image_url),
    followers:
      typeof followers === 'number' && Number.isInteger(followers) && followers >= 0
        ? Math.min(followers, 2_147_483_647)
        : null,
  };
}

/**
 * `profile_image_url` → the 400×400 variant on pbs.twimg.com (X serves `_normal` 48×48 by default),
 * or null for anything else: the default picture (abs.twimg.com), another host, a non-https URL.
 */
export function avatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 400) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'pbs.twimg.com' || u.username || u.password) {
    return null;
  }
  if (!/^\/profile_images\/\d{1,25}\/[A-Za-z0-9_.-]{1,120}$/.test(u.pathname)) return null;
  const path = u.pathname.replace(/_(normal|bigger|mini|200x200)(\.[a-z]{3,4})$/i, '_400x400$2');
  return `https://pbs.twimg.com${path}`;
}

export const AVATAR_MAX_BYTES = 1_048_576;
const AVATAR_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/**
 * Fetches a stored picture URL for `GET /me/avatar`. Returns the bytes and their type, or null when
 * X does not serve it (any non-2xx, a redirect, a non-image or one over 1 MB): the site then draws
 * initials. Redirects are not followed: `redirect: 'manual'` hands back the 3xx, which is not `ok`.
 * (`'error'` throws in workerd without the `fetch_redirect_error` flag, which made every picture
 * fall back to initials on the live site.)
 */
export async function fetchAvatar(
  fetchFn: FetchLike,
  url: string,
): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  if (avatarUrl(url) !== url) return null;
  const r = await fetchFn(url, {
    headers: { accept: 'image/*' },
    redirect: 'manual',
    signal: AbortSignal.timeout(X_TIMEOUT_MS),
  }).catch(() => null);
  if (!r?.ok) return null;
  const type = (r.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!AVATAR_TYPES.has(type)) return null;
  const declared = Number(r.headers.get('content-length') ?? '0');
  if (declared > AVATAR_MAX_BYTES) return null;
  const bytes = await r.arrayBuffer().catch(() => null);
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > AVATAR_MAX_BYTES) return null;
  return { bytes, type };
}
