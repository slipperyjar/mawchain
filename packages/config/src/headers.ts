/**
 * Security headers of the static apps (P19, finding 001): one Content-Security-Policy per app and
 * environment, built from `chain.json` and `bridge.json`, plus anti-framing and the usual
 * hardening headers. Written as Netlify `_headers` by `securityHeaders()` (`@degen/ui/vite`), by the
 * hub prerender and by the docs post-build step.
 *
 * Build-time only (it uses `node:crypto`): import it as `@degen/config/headers`, never from app code.
 */
import { createHash } from 'node:crypto';
import { bridgeNetwork } from './bridge.ts';
import { APP_URLS, ENDPOINTS } from './generated.ts';
import type { AppName, DegenEnv } from './generated.ts';

/**
 * Third-party hosts an app loads code or frames from. These are vendor hosts, not network
 * parameters, so they live here and not in `chain.json`.
 * - faucet: the Turnstile widget needs `script-src` and `frame-src` on this host (Cloudflare
 *   Turnstile CSP reference; `connect-src` only for pre-clearance, which the faucet does not use).
 */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/** Who may frame a page: nobody (every app page) or anyone (the screener embed only). */
export type FrameAncestors = "'none'" | '*';

export interface CspInput {
  app: AppName;
  env: DegenEnv;
  /** `'sha256-…'` sources of the inline scripts in the built HTML (see `inlineScriptHashes`). */
  scriptHashes?: readonly string[];
  /** Allow WebAssembly compilation (`'wasm-unsafe-eval'`): the docs search index (Pagefind). */
  wasm?: boolean;
  /** Default `'none'`. */
  frameAncestors?: FrameAncestors;
}

/** Ordered CSP directives: name → sources (an empty list is a valueless directive). */
export type CspDirectives = Array<[string, string[]]>;

function origin(url: string): string {
  return new URL(url).origin;
}

function uniq(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

/** Origins of the chain and API endpoints and of every app of the environment. */
export function networkOrigins(env: DegenEnv): string[] {
  const e = ENDPOINTS[env];
  return uniq([
    ...[e.rpc, e.rpcWs, e.rest, e.api, e.apiWs].map(origin),
    ...Object.values(APP_URLS[env]).map(origin),
  ]);
}

/** RPC origins of the external bridge networks (`bridge.json`) the bridge app talks to. */
export function bridgeOrigins(env: DegenEnv): string[] {
  return uniq(
    bridgeNetwork(env).chains.flatMap((c) => [origin(c.rpc), ...(c.ws ? [origin(c.ws)] : [])]),
  );
}

/** The directives of an app page. Pure: the same input always gives the same policy. */
export function cspDirectives(input: CspInput): CspDirectives {
  const { app, env } = input;
  const scripts = ["'self'", ...(input.scriptHashes ?? []).map((h) => `'${h}'`)];
  if (input.wasm) scripts.push("'wasm-unsafe-eval'");
  const frames = ["'self'"];
  const connect = ["'self'", ...networkOrigins(env)];
  if (app === 'faucet') {
    scripts.push(TURNSTILE_ORIGIN);
    frames.push(TURNSTILE_ORIGIN);
  }
  if (app === 'bridge') connect.push(...bridgeOrigins(env));

  const d: CspDirectives = [
    ['default-src', ["'self'"]],
    ['script-src', uniq(scripts)],
    // React style attributes and the chart libraries need inline styles; styles cannot run code.
    ['style-src', ["'self'", "'unsafe-inline'"]],
    // Token logos and NFT media are user content served from the API or any https host.
    ['img-src', ["'self'", 'data:', 'blob:', 'https:']],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', uniq(connect)],
    ['frame-src', uniq(frames)],
    ['worker-src', ["'self'", 'blob:']],
    ['manifest-src', ["'self'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
    ['frame-ancestors', [input.frameAncestors ?? "'none'"]],
  ];
  if (env !== 'local') d.push(['upgrade-insecure-requests', []]);
  return d;
}

export function serializeCsp(directives: CspDirectives): string {
  return directives
    .map(([name, src]) => (src.length ? `${name} ${src.join(' ')}` : name))
    .join('; ');
}

export function contentSecurityPolicy(input: CspInput): string {
  return serializeCsp(cspDirectives(input));
}

/** A Netlify header rule: a path pattern and its headers. */
export interface HeaderRule {
  path: string;
  headers: Array<[string, string]>;
}

/** Headers every page gets besides the CSP. */
export const BASE_HEADERS: ReadonlyArray<[string, string]> = [
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'],
];

/**
 * App routes of the screener that must refuse framing. Listed one by one because Netlify combines
 * every rule that matches a path, and `/embed/*` must stay frameable (P12 §3). The screener also
 * refuses to render its app inside a frame (`apps/screener/src/main.tsx`), which covers any path
 * that is not listed here.
 */
export const SCREENER_APP_PATHS = [
  '/',
  '/index.html',
  '/new',
  '/gainers',
  '/graduated',
  '/watchlist',
  '/api',
  '/t/*',
] as const;
export const SCREENER_EMBED_PATHS = ['/embed/*', '/embed.html'] as const;

export interface HeaderOptions {
  scriptHashes?: readonly string[];
  wasm?: boolean;
}

function pageHeaders(input: CspInput): Array<[string, string]> {
  const h: Array<[string, string]> = [
    ['Content-Security-Policy', contentSecurityPolicy(input)],
    ...BASE_HEADERS,
  ];
  if ((input.frameAncestors ?? "'none'") === "'none'") h.push(['X-Frame-Options', 'DENY']);
  return h;
}

/** The security header rules of an app: `/*` for every app except the screener (see above). */
export function securityHeaderRules(
  app: AppName,
  env: DegenEnv,
  opts: HeaderOptions = {},
): HeaderRule[] {
  const base = { app, env, scriptHashes: opts.scriptHashes, wasm: opts.wasm };
  if (app !== 'screener') return [{ path: '/*', headers: pageHeaders(base) }];
  return [
    ...SCREENER_APP_PATHS.map((path) => ({ path, headers: pageHeaders(base) })),
    ...SCREENER_EMBED_PATHS.map((path) => ({
      path,
      headers: pageHeaders({ ...base, frameAncestors: '*' }),
    })),
  ];
}

/** Netlify `_headers` text. */
export function renderNetlifyHeaders(rules: readonly HeaderRule[], source: string): string {
  const lines = [`# generated by ${source} - do not edit`];
  for (const r of rules) {
    lines.push(r.path);
    for (const [k, v] of r.headers) {
      if (/[\r\n]/.test(k) || /[\r\n]/.test(v)) throw new Error(`header ${k} has a line break`);
      lines.push(`  ${k}: ${v}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
/** Data blocks the browser never runs. Import maps and speculation rules are policed, so hashed. */
const DATA_TYPE_RE = /\btype\s*=\s*["']?application\/(ld\+)?json\b/i;

/**
 * `sha256-…` of every inline script in an HTML document, the way browsers hash them: over the
 * exact text between the tags, UTF-8 encoded. Scripts with `src` and JSON data blocks are skipped.
 */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = m[1] ?? '';
    const body = m[2] ?? '';
    if (/\bsrc\s*=/i.test(attrs) || body.trim() === '') continue;
    if (DATA_TYPE_RE.test(attrs)) continue;
    out.push(`sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}`);
  }
  return uniq(out);
}

/**
 * Inline event handler attributes (`onclick=` …) and `javascript:` URLs in an HTML document. A
 * strict CSP blocks them, so a build that ships one would ship a broken control: callers fail the
 * build instead.
 */
export function blockedInlineCode(html: string): string[] {
  const markup = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '<script></script>')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '<style></style>');
  const found: string[] = [];
  for (const m of markup.matchAll(/<[a-zA-Z][^>]*?\s(on[a-z]+)\s*=/g)) found.push(m[1] ?? 'on*');
  for (const m of markup.matchAll(/\s(?:href|src|action)\s*=\s*["']?\s*(javascript:)/gi))
    found.push(m[1] ?? 'javascript:');
  return found;
}
