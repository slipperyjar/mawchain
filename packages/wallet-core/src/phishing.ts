/**
 * Phishing checks for the origin of every dApp request (P08 §1):
 * - the origin is always shown large on the request screen;
 * - official origins (`{DOMAIN}`, `*.{DOMAIN}` over https, the local app ports of 00 §6) get the
 *   `OFFICIAL` badge;
 * - a local blocklist, refreshed from `https://{DOMAIN}/wallet-blocklist.json`, blocks known
 *   phishing hosts and their subdomains;
 * - punycode hosts and hosts within Levenshtein distance 2 of an official host (or that wrap the
 *   official domain inside another one) are flagged as look-alikes.
 */
import { APP_URLS, BRAND, ENVS } from '@degen/config';
import { LOOKALIKE_MAX_DISTANCE } from './constants.ts';
import { levenshtein } from './levenshtein.ts';

export type OriginLevel = 'official' | 'unknown' | 'suspicious' | 'blocked';

export interface OriginCheck {
  origin: string;
  host: string;
  level: OriginLevel;
  /** Human-readable reasons, most important first (empty for official and plain unknown). */
  reasons: string[];
}

export interface Blocklist {
  /** Unix ms of the list the wallet holds. */
  updatedAt: number;
  /** Lower-case host names; a listed host blocks its subdomains too. */
  hosts: string[];
}

export const EMPTY_BLOCKLIST: Blocklist = { updatedAt: 0, hosts: [] };

const DOMAIN = BRAND.domain.toLowerCase();

/** Every official host name (apex, app subdomains of every environment). */
export function officialHosts(): string[] {
  const hosts = new Set<string>([DOMAIN]);
  for (const env of ENVS) {
    if (env === 'local') continue;
    for (const url of Object.values(APP_URLS[env])) hosts.add(new URL(url).hostname);
  }
  return [...hosts];
}

/** Local app origins (http://localhost:300x) count as official only on the local network. */
function localAppOrigins(): Set<string> {
  return new Set(Object.values(APP_URLS.local).map((u) => new URL(u).origin));
}

export function isOfficialOrigin(origin: string): boolean {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (localAppOrigins().has(u.origin)) return true;
  if (u.protocol !== 'https:' || u.port !== '') return false;
  const h = u.hostname.toLowerCase();
  return h === DOMAIN || h.endsWith(`.${DOMAIN}`);
}

/** Parses the remote blocklist JSON: `{ "hosts": ["evil.example", …], "updatedAt"?: number }`. */
export function parseBlocklist(raw: unknown, now = Date.now()): Blocklist {
  const r = raw as { hosts?: unknown; domains?: unknown; updatedAt?: unknown } | null;
  const list = Array.isArray(r?.hosts) ? r.hosts : Array.isArray(r?.domains) ? r.domains : null;
  if (!list) throw new Error('The blocklist must be an object with a "hosts" array');
  const hosts = [
    ...new Set(
      list
        .filter((h): h is string => typeof h === 'string')
        .map((h) => h.trim().toLowerCase().replace(/^\*\./, '').replace(/\.$/, ''))
        .filter((h) => /^[a-z0-9.-]{1,253}$/.test(h) && h.includes('.')),
    ),
  ];
  const updatedAt = typeof r?.updatedAt === 'number' ? r.updatedAt : now;
  return { updatedAt, hosts };
}

function isBlocked(host: string, list: Blocklist): boolean {
  return list.hosts.some((b) => host === b || host.endsWith(`.${b}`));
}

/** The last two labels: "swap.evil.io" → "evil.io". Good enough for look-alike scoring. */
function registrable(host: string): string {
  const parts = host.split('.');
  return parts.slice(-2).join('.');
}

function lookalikeReason(host: string): string | null {
  const official = officialHosts();
  const apexLabel = DOMAIN.split('.')[0] ?? DOMAIN;
  if (host.split('.').some((l) => l.startsWith('xn--'))) {
    return 'Internationalized (punycode) domain: letters may imitate an official site';
  }
  // The official domain wrapped inside another registrable domain: swap.degen.example.evil.io.
  if (host.includes(`${DOMAIN}.`) || host.includes(`${DOMAIN}-`)) {
    return `The address contains ${DOMAIN} but belongs to another domain`;
  }
  const reg = registrable(host);
  for (const o of official) {
    const d = levenshtein(host, o, LOOKALIKE_MAX_DISTANCE);
    if (d > 0 && d <= LOOKALIKE_MAX_DISTANCE) return `Looks like ${o}, an official site`;
  }
  const dReg = levenshtein(reg, DOMAIN, LOOKALIKE_MAX_DISTANCE);
  if (dReg > 0 && dReg <= LOOKALIKE_MAX_DISTANCE)
    return `Looks like ${DOMAIN}, the official domain`;
  const label = reg.split('.')[0] ?? '';
  const dLabel = levenshtein(label, apexLabel, 1);
  if (reg !== DOMAIN && label !== apexLabel && dLabel <= 1 && label.length >= 4) {
    return `Looks like ${DOMAIN}, the official domain`;
  }
  return null;
}

/** Classifies an origin. Blocklisted beats everything; official beats look-alike checks. */
export function checkOrigin(origin: string, blocklist: Blocklist = EMPTY_BLOCKLIST): OriginCheck {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return { origin, host: origin, level: 'suspicious', reasons: ['The site address is invalid'] };
  }
  const host = u.hostname.toLowerCase();
  const reasons: string[] = [];
  if (isBlocked(host, blocklist)) {
    return {
      origin: u.origin,
      host: u.host,
      level: 'blocked',
      reasons: ['This site is on the phishing blocklist'],
    };
  }
  if (isOfficialOrigin(u.origin))
    return { origin: u.origin, host: u.host, level: 'official', reasons };
  if (u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(host)) {
    reasons.push('The connection is not encrypted (http)');
  }
  const look = lookalikeReason(host);
  if (look) reasons.unshift(look);
  return {
    origin: u.origin,
    host: u.host,
    level: reasons.length ? 'suspicious' : 'unknown',
    reasons,
  };
}

/** Where the remote blocklist lives for the wallet's environment. */
export function blocklistUrl(): string {
  return `https://${DOMAIN}/wallet-blocklist.json`;
}

/** Downloads the remote blocklist (no cookies, no cache, 10 s timeout); parse with `parseBlocklist`. */
export async function fetchRemoteBlocklist(url: string = blocklistUrl()): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await globalThis.fetch(url, {
      credentials: 'omit',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`blocklist HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
