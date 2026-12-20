/**
 * Worker bindings and configuration (02 §3.3). Secrets are Worker secrets (`wrangler secret put`),
 * plain settings are `vars` in wrangler.jsonc; nothing here reaches the browser except the Turnstile
 * site key (public by design) and the project's X handle.
 */
import { APP_URLS, BRAND, parseEnv, type DegenEnv } from '@degen/config';

/** The subset of the D1 API the Worker uses; the real binding and Miniflare's both satisfy it. */
export interface D1Result<T> {
  results: T[];
  success: boolean;
  meta: { changes?: number; last_row_id?: number; rows_read?: number; rows_written?: number };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

/** Static assets binding (`assets.binding` in wrangler.jsonc). */
export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DB?: D1Database;
  ASSETS?: AssetsFetcher;
  /** `local`, `devnet` or `testnet` (@degen/config); default `testnet`. */
  DEGEN_ENV?: string;
  /** Public origin of the site when it is not `APP_URLS[env].waitlist` (e.g. the apex before launch). */
  SITE_URL?: string;
  /** `0` pauses new sign-ups (existing entrants keep working). */
  WAITLIST_OPEN?: string;
  X_CLIENT_ID?: string;
  /** Confidential X client (Web App); leave empty for a public client. */
  X_CLIENT_SECRET?: string;
  /** ≥ 32 random characters: signs the session and the OAuth state cookie, salts IP hashes. */
  SESSION_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
}

export interface Config {
  env: DegenEnv;
  /** Origin of the site, no trailing slash: OAuth redirect, the X callback redirect, CSRF. */
  siteUrl: string;
  /** Variables (and the DB binding) missing for sign-ups; empty when fully configured. */
  missing: string[];
  /** Sign-ups accepted: nothing missing and WAITLIST_OPEN is not `0`. */
  open: boolean;
  paused: boolean;
  xClientId: string;
  xClientSecret: string | null;
  sessionSecret: string;
  turnstileSiteKey: string | null;
  turnstileSecret: string | null;
  /** The project's X handle from chain.json `brand.x`; null while it is a placeholder. */
  xHandle: string | null;
}

const trimmed = (v: string | undefined) => (v ?? '').trim();
const isPlaceholder = (v: string) => /[<>]/.test(v);

/** `https://x.com/<handle>` → the handle, or null for a placeholder or another URL shape. */
export function handleFromUrl(url: string): string | null {
  if (isPlaceholder(url)) return null;
  try {
    const u = new URL(url);
    if (!/^(www\.)?(x|twitter)\.com$/.test(u.hostname)) return null;
    const h = u.pathname.split('/').filter(Boolean)[0] ?? '';
    return /^[A-Za-z0-9_]{1,15}$/.test(h) ? h : null;
  } catch {
    return null;
  }
}

function origin(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${u.host}`;
}

/** `brand` is injectable for tests; the Worker always uses chain.json (`BRAND`). */
export function readConfig(env: Env, brand: { x: string } = BRAND): Config {
  const degenEnv = parseEnv(trimmed(env.DEGEN_ENV)) ?? 'testnet';
  const siteUrl = origin(trimmed(env.SITE_URL) || APP_URLS[degenEnv].waitlist);
  const sessionSecret = trimmed(env.SESSION_SECRET);
  const xClientId = trimmed(env.X_CLIENT_ID);
  const missing: string[] = [];
  if (!env.DB) missing.push('DB');
  if (sessionSecret.length < 32) missing.push('SESSION_SECRET');
  if (!xClientId) missing.push('X_CLIENT_ID');
  // Turnstile is all or nothing: a site key without its secret would show a captcha nobody
  // checks, a secret without the key would refuse every sign-in.
  const tsKey = trimmed(env.TURNSTILE_SITE_KEY);
  const tsSecret = trimmed(env.TURNSTILE_SECRET);
  if (tsKey && !tsSecret) missing.push('TURNSTILE_SECRET');
  if (tsSecret && !tsKey) missing.push('TURNSTILE_SITE_KEY');
  const paused = trimmed(env.WAITLIST_OPEN) === '0';
  return {
    env: degenEnv,
    siteUrl,
    missing,
    open: missing.length === 0 && !paused,
    paused,
    xClientId,
    xClientSecret: trimmed(env.X_CLIENT_SECRET) || null,
    sessionSecret,
    turnstileSiteKey: tsKey && tsSecret ? tsKey : null,
    turnstileSecret: tsKey && tsSecret ? tsSecret : null,
    xHandle: handleFromUrl(brand.x),
  };
}
