/**
 * Post links of `link` quests: replies and quotes are checked by their URL. The handle in the URL
 * must be the X account linked to the address; one post proves one completion (link_claims).
 * Without stored X tokens we cannot read the post itself, so the URL is the evidence (P17 §1).
 */

const HOSTS = new Set([
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  'mobile.x.com',
]);

export interface PostLink {
  handle: string;
  statusId: string;
  /** canonical form stored as evidence */
  url: string;
}

/** Parses `https://x.com/<handle>/status/<id>` (twitter.com and mobile hosts too). */
export function parsePostLink(raw: unknown): PostLink | null {
  if (typeof raw !== 'string' || raw.length > 300) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !HOSTS.has(url.hostname.toLowerCase())) return null;
  if (url.username || url.password || url.port) return null;
  const m = /^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/([0-9]{1,25})\/?$/.exec(url.pathname);
  if (!m?.[1] || !m[2]) return null;
  return { handle: m[1], statusId: m[2], url: `https://x.com/${m[1]}/status/${m[2]}` };
}

export const sameHandle = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
