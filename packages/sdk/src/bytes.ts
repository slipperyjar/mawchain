import { base64, hex, utf8 } from '@scure/base';

/** UTF-8 encode. */
export const utf8Encode = (s: string): Uint8Array => utf8.decode(s);
/** UTF-8 decode. */
export const utf8Decode = (b: Uint8Array): string => utf8.encode(b);
/** Lowercase hex. */
export const toHex = (b: Uint8Array): string => hex.encode(b);
/** Hex (either case) → bytes; throws on odd length or non-hex. */
export const fromHex = (s: string): Uint8Array => hex.decode(s.toLowerCase());
/** Standard base64 with padding. */
export const toBase64 = (b: Uint8Array): string => base64.encode(b);
/** Standard base64 → bytes. */
export const fromBase64 = (s: string): Uint8Array => base64.decode(s);

/** Concatenates byte arrays. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Bytewise comparison: -1, 0 or 1. */
export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] as number) - (b[i] as number);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return compareBytes(a, b) === 0;
}

/** Cryptographically random bytes (WebCrypto: browsers, workers, Node ≥ 19). */
export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}
