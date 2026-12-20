/**
 * SSRF-safe fetch of untrusted URLs (NFT metadata, P06 §1): `https` only (plus `ipfs://` through
 * the configured gateway), no userinfo, default ports, every resolved address checked against
 * private / loopback / link-local / reserved ranges inside the socket's own DNS lookup (so DNS
 * rebinding cannot swap the address after the check), 5 s timeout, 256 KB cap, ≤ 2 redirects that
 * are checked again. `allowPrivate` (localnet only) also allows `http` and private hosts.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

export class UnsafeUrlError extends Error {}

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

export function isPrivateAddress(ip: string): boolean {
  const fam = isIP(ip);
  if (fam === 4) return blocked.check(ip, 'ipv4');
  if (fam === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped?.[1]) return blocked.check(mapped[1], 'ipv4');
    return blocked.check(ip, 'ipv6');
  }
  return true;
}

export interface SafeFetchOptions {
  ipfsGateway: string;
  allowPrivate?: boolean;
  /** `METADATA_URL_ALIAS` pairs: a URL under `from` is read from `to` instead (localnet media). */
  aliases?: ReadonlyArray<UrlAlias>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

/** A URL prefix read from another base: `https://media.{DOMAIN}` → `http://127.0.0.1:8080/media`. */
export interface UrlAlias {
  from: string;
  to: string;
}

/** The first alias whose `from` is a path prefix of `uri` rewrites it; other URIs stay as they are. */
export function applyAliases(uri: string, aliases: ReadonlyArray<UrlAlias> = []): string {
  for (const a of aliases) {
    if (uri === a.from || uri.startsWith(`${a.from}/`)) return a.to + uri.slice(a.from.length);
  }
  return uri;
}

/** How untrusted URIs become fetchable and displayable URLs (set once from the env by main.ts). */
export interface UrlPolicy {
  ipfsGateway: string;
  allowPrivate: boolean;
  aliases: ReadonlyArray<UrlAlias>;
}

const DEFAULT_POLICY: UrlPolicy = {
  ipfsGateway: 'https://ipfs.io/ipfs/',
  allowPrivate: false,
  aliases: [],
};
let policy: UrlPolicy = DEFAULT_POLICY;

export function setUrlPolicy(p: Partial<UrlPolicy>): void {
  policy = { ...DEFAULT_POLICY, ...p };
}

export function urlPolicy(): UrlPolicy {
  return policy;
}

/**
 * Display URL of an untrusted image URI (collection `image_uri`, metadata `image`): `ipfs://`
 * through the gateway, then only https (http and private hosts with `allowPrivate`); anything
 * else, `data:` included, is null (02 §7 "Display URLs"). Aliases are not applied: they say where
 * the indexer reads a URL from, which is not where a browser reads it from (in compose the
 * indexer reaches the API as `api:8080`, the browser as `127.0.0.1:8080`).
 */
export function displayUrl(
  raw: string | null | undefined,
  p: Pick<UrlPolicy, 'ipfsGateway' | 'allowPrivate'> = policy,
): string | null {
  const v = raw?.trim();
  if (!v || v.length > 1024) return null;
  try {
    return checkUrl(resolveUri(v, p.ipfsGateway), p.allowPrivate).toString();
  } catch {
    return null;
  }
}

/** `ipfs://CID/path` and `ipfs://ipfs/CID/path` → gateway URL; other URLs are returned as is. */
export function resolveUri(uri: string, gateway: string): string {
  if (uri.startsWith('ipfs://')) {
    const path = uri.slice('ipfs://'.length).replace(/^ipfs\//, '');
    return `${gateway}${path}`;
  }
  return uri;
}

export function checkUrl(raw: string, allowPrivate: boolean): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UnsafeUrlError('invalid URL');
  }
  if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:'))
    throw new UnsafeUrlError(`scheme ${u.protocol} is not allowed`);
  if (u.username || u.password) throw new UnsafeUrlError('userinfo is not allowed');
  if (u.port && !allowPrivate) throw new UnsafeUrlError('custom ports are not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && isIP(host) && isPrivateAddress(host))
    throw new UnsafeUrlError('private address');
  if (!allowPrivate && /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(host))
    throw new UnsafeUrlError('local host name');
  return u;
}

/** Fetches `uri` and returns the body as text (UTF-8). */
export async function safeFetchText(
  uri: string,
  opts: SafeFetchOptions,
): Promise<{ body: string; contentType: string }> {
  const allowPrivate = opts.allowPrivate ?? false;
  let url = checkUrl(resolveUri(applyAliases(uri, opts.aliases), opts.ipfsGateway), allowPrivate);
  for (let hop = 0; hop <= (opts.maxRedirects ?? 2); hop++) {
    const res = await once(url, opts, allowPrivate);
    if (res.redirect) {
      url = checkUrl(new URL(res.redirect, url).toString(), allowPrivate);
      continue;
    }
    return { body: res.body, contentType: res.contentType };
  }
  throw new UnsafeUrlError('too many redirects');
}

function once(
  url: URL,
  opts: SafeFetchOptions,
  allowPrivate: boolean,
): Promise<{ redirect: string | null; body: string; contentType: string }> {
  const maxBytes = opts.maxBytes ?? 256 * 1024;
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const lookup = (
    hostname: string,
    options: { all?: boolean },
    cb: (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void,
  ) => {
    dnsLookup(hostname, { all: true }, (err, addrs) => {
      if (err) return cb(err, '', 0);
      const bad = !allowPrivate && addrs.some((a) => isPrivateAddress(a.address));
      if (bad || addrs.length === 0)
        return cb(new UnsafeUrlError(`${hostname} resolves to a private address`), '', 0);
      if (options.all) return cb(null, addrs);
      const first = addrs[0] as LookupAddress;
      return cb(null, first.address, first.family);
    });
  };
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      {
        method: 'GET',
        lookup,
        headers: { accept: 'application/json', 'user-agent': 'degen-indexer/1' },
        timeout: timeoutMs,
      },
      (res: IncomingMessage) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          resolve({ redirect: res.headers.location, body: '', contentType: '' });
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status}`));
          return;
        }
        const len = Number(res.headers['content-length'] ?? 0);
        if (len > maxBytes) {
          res.destroy();
          reject(new Error(`body larger than ${maxBytes} bytes`));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy(new Error(`body larger than ${maxBytes} bytes`));
            return;
          }
          chunks.push(c);
        });
        res.on('error', reject);
        res.on('end', () =>
          resolve({
            redirect: null,
            body: Buffer.concat(chunks).toString('utf8'),
            contentType: String(res.headers['content-type'] ?? ''),
          }),
        );
      },
    );
    const timer = setTimeout(() => req.destroy(new Error('timeout')), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}
