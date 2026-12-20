/**
 * Web Crypto helpers (Workers and Node ≥ 22 alike): HMAC-signed tokens for the session and the X
 * OAuth state cookie, PKCE, random bytes and salted IP hashes.
 */
const enc = new TextEncoder();

export function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

export async function sha256(data: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(data)));
}

/** RFC 7636 S256 challenge of a PKCE verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(await sha256(verifier));
}

const keys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string, purpose: string): Promise<CryptoKey> {
  const id = `${purpose}\u0000${secret}`;
  let key = keys.get(id);
  if (!key) {
    key = crypto.subtle.importKey(
      'raw',
      enc.encode(`${purpose}:${secret}`),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    );
    keys.set(id, key);
  }
  return key;
}

/** `payload.signature`, both base64url; `purpose` separates the session from the OAuth state. */
export async function signToken(
  payload: unknown,
  secret: string,
  purpose: string,
): Promise<string> {
  const body = base64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret, purpose), enc.encode(body));
  return `${body}.${base64url(new Uint8Array(sig))}`;
}

/** The payload of a token signed with the same secret and purpose, or null (constant-time check). */
export async function verifyToken<T>(
  token: string | null,
  secret: string,
  purpose: string,
): Promise<T | null> {
  if (!token) return null;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    sigBytes = fromBase64url(sig);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify(
    'HMAC',
    await hmacKey(secret, purpose),
    sigBytes,
    enc.encode(body),
  );
  if (!ok) return null;
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64url(body))) as T;
  } catch {
    return null;
  }
}

/** Salted, truncated hash of the client IP: rate limits without storing addresses. */
export async function ipHash(ip: string, secret: string): Promise<string> {
  return base64url(await sha256(`ip:${secret}:${ip}`)).slice(0, 22);
}
