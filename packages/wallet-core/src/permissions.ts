/**
 * Connected sites (P08 §2.8, §3): permissions are stored per origin. Without a `connect` approval a
 * site gets `4100 Unauthorized` from every method (02 §5); every signature still asks the user.
 */
export type SitePermission = 'account' | 'sign';

export interface ConnectedSite {
  origin: string;
  permissions: SitePermission[];
  connectedAt: number;
  lastUsedAt: number;
}

export type SiteMap = Record<string, ConnectedSite>;

/** Canonical origin of a URL or origin string (scheme://host[:port]); throws on anything else. */
export function canonicalOrigin(input: string): string {
  const u = new URL(input);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error(`Unsupported origin scheme ${u.protocol}`);
  }
  return u.origin;
}

export function hostOf(origin: string): string {
  return new URL(origin).host;
}

export function grant(sites: SiteMap, origin: string, now: number): SiteMap {
  const prev = sites[origin];
  return {
    ...sites,
    [origin]: {
      origin,
      permissions: ['account', 'sign'],
      connectedAt: prev?.connectedAt ?? now,
      lastUsedAt: now,
    },
  };
}

export function revoke(sites: SiteMap, origin: string): SiteMap {
  return Object.fromEntries(Object.entries(sites).filter(([o]) => o !== origin));
}

export function isConnected(sites: SiteMap, origin: string): boolean {
  return Boolean(sites[origin]?.permissions.includes('account'));
}

export function touchSite(sites: SiteMap, origin: string, now: number): SiteMap {
  const s = sites[origin];
  return s ? { ...sites, [origin]: { ...s, lastUsedAt: now } } : sites;
}
