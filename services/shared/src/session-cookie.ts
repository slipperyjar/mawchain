/**
 * Session cookie format (02 §6), shared by the API (which issues it), the faucet (P09) and the
 * quests functions (P17), which only read it:
 * `degen_session = base64url(JSON{addr,exp}).base64url(HMAC-SHA256(SESSION_SECRET))`.
 * Signatures are compared with `timingSafeEqual`. Pure Node crypto, no Redis, so serverless
 * functions can import it alone (revocation lives in `session.ts`).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isAddress } from '@degen/sdk/address';

export const SESSION_COOKIE = 'degen_session';
export const SESSION_TTL_MS = 30 * 86_400_000;

export interface SessionClaims {
  addr: string;
  exp: number;
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signSession(claims: SessionClaims, secret: string): string {
  const payload = b64u(JSON.stringify({ addr: claims.addr, exp: claims.exp }));
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

/** Returns the claims of a valid, unexpired cookie value, else null. */
export function verifySession(
  value: string,
  secret: string,
  now = Date.now(),
): (SessionClaims & { sig: string }) | null {
  const dot = value.indexOf('.');
  if (dot <= 0 || dot !== value.lastIndexOf('.')) return null;
  const payload = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  const want = createHmac('sha256', secret).update(payload).digest();
  let got: Buffer;
  try {
    got = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as Partial<SessionClaims>;
    if (
      typeof c.addr !== 'string' ||
      !isAddress(c.addr) ||
      typeof c.exp !== 'number' ||
      c.exp <= now
    )
      return null;
    return { addr: c.addr, exp: c.exp, sig };
  } catch {
    return null;
  }
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
