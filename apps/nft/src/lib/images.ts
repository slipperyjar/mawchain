/**
 * NFT media is untrusted (P15 §5): images load only over https (the indexer already rewrote
 * `ipfs://` to the gateway of its config, 02 §7), plus plain http from the loopback API on the
 * localnet. `data:` URLs, credentials and SVG files are never rendered: SVG art is rasterized
 * before it reaches the media service and is not embedded as is.
 */
import { BRAND, endpoints, type DegenEnv } from '@degen/config';

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
const MEDIA_HOST = `media.${BRAND.domain}`;

export function safeImageUrl(url: string | null | undefined, env: DegenEnv): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.protocol === 'http:') {
    if (env !== 'local' || !LOOPBACK.test(u.hostname)) return null;
  } else if (u.protocol !== 'https:') return null;
  if (/\.svgz?$/i.test(u.pathname)) return null;
  // localnet: on-chain URIs name the public media host (chain rule: https or ipfs only), and the
  // local API serves the same keys under /media (02 §7 "Display URLs")
  if (env === 'local' && u.protocol === 'https:' && u.host === MEDIA_HOST)
    return `${endpoints('local').api}/media${u.pathname}`;
  return u.toString();
}
