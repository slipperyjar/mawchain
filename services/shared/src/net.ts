/**
 * Client addresses: the IP allowlist of the internal API and the client IP behind reverse proxies
 * (API and faucet).
 */
import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

const PRIVATE_V4 = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '127.0.0.0/8',
  '100.64.0.0/10',
];
const PRIVATE_V6 = ['::1/128', 'fc00::/7', 'fe80::/10'];

/** IP allowlist: explicit IPs/CIDRs, or the private ranges when the list is empty. */
export function ipAllowlist(entries: readonly string[]): (ip: string) => boolean {
  const list = new BlockList();
  const add = (entry: string) => {
    const [addr, bits] = entry.split('/');
    const fam = isIP(addr ?? '');
    if (!addr || fam === 0)
      throw new Error(`INTERNAL_ALLOWED_IPS: "${entry}" is not an IP or CIDR`);
    const type = fam === 4 ? 'ipv4' : 'ipv6';
    if (bits === undefined) list.addAddress(addr, type);
    else list.addSubnet(addr, Number(bits), type);
  };
  if (entries.length === 0) [...PRIVATE_V4, ...PRIVATE_V6].forEach(add);
  else entries.forEach(add);
  return (ip: string) => {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
    if (mapped) return list.check(mapped, 'ipv4');
    const fam = isIP(ip);
    return fam === 4 ? list.check(ip, 'ipv4') : fam === 6 ? list.check(ip, 'ipv6') : false;
  };
}

const isPrivate = ipAllowlist([]);

/**
 * Trust function for Fastify's `trustProxy` (proxy-addr: `i` = 0 is the socket peer, then the
 * X-Forwarded-For entries from the right). The peer must be a private or loopback address (nginx
 * on the host or the docker bridge); after it, `hops − 1` more proxies are trusted by count (a CDN
 * in front of nginx). Entries further left were written by the client and are never trusted, and a
 * client that reaches the port directly from a public address cannot spoof its IP.
 */
export function proxyTrust(hops: number): (addr: string, i: number) => boolean {
  return (addr, i) => i < hops && (i > 0 || isPrivate(addr));
}

/** The client IP of a raw request (WS upgrade) by the same rule as Fastify's `req.ip`. */
export function clientIp(req: IncomingMessage, hops: number): string {
  const raw = req.headers['x-forwarded-for'];
  const forwarded = (Array.isArray(raw) ? raw.join(',') : (raw ?? ''))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse();
  const chain = [req.socket.remoteAddress ?? 'unknown', ...forwarded];
  const trust = proxyTrust(hops);
  let i = 0;
  while (i < chain.length - 1 && trust(chain[i] ?? '', i)) i++;
  return chain[i] ?? 'unknown';
}
