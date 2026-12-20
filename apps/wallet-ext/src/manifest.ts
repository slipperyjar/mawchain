/**
 * Manifest values derived from @degen/config (never hardcoded): host permissions for every
 * environment's endpoints (the user can switch networks in Settings) and the blocklist host.
 */
import { BRAND, ENDPOINTS, ENVS } from '@degen/config';

/** Match pattern of an endpoint URL: scheme + host, any path (Chrome ignores the port). */
export function matchPattern(url: string): string {
  const u = new URL(url.replace(/^ws/, 'http'));
  return `${u.protocol}//${u.hostname}/*`;
}

/** Origins the service worker and pages fetch from: RPC, REST, API of every env, the blocklist. */
export function hostPermissions(): string[] {
  const set = new Set<string>();
  for (const env of ENVS) {
    const e = ENDPOINTS[env];
    for (const url of [e.rpc, e.rest, e.api]) set.add(matchPattern(url));
  }
  set.add(`https://${BRAND.domain}/*`);
  return [...set].sort();
}

/** Pages that get `window.degen`: every https site plus local dev servers. */
export const CONTENT_MATCHES = ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'];

/** Asked at runtime when the user saves a custom node (Settings → Network). */
export const OPTIONAL_HOSTS = ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'];

/** MV3 pages: own scripts only, no eval, no remote code (P08 §5). */
export const EXTENSION_CSP =
  "script-src 'self'; object-src 'self'; base-uri 'none'; frame-ancestors 'none'";

export const WALLET_NAME = `${BRAND.short} Wallet`;
