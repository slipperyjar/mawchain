/**
 * Client-side mirror of the x/token checks a launchpad coin goes through (01 §6,
 * chain/x/token/types/validation.go), so the form refuses what the chain would refuse before the
 * user pays gas for a failed tx. Every function returns an English error or null.
 *
 * Unicode categories come from the JS engine (`\p{…}`); Go and V8 may disagree on code points
 * assigned in the newest Unicode version (UNVERIFIED for those, the chain stays the judge).
 */

export const MAX_NAME_CHARS = 32;
export const MAX_SYMBOL_CHARS = 10;
export const MAX_SOCIAL_BYTES = 256;
export const MAX_IMAGE_URI_BYTES = 512;
/** x/token params.max_description_len default (TUNE); the live value comes from the chain. */
export const DEFAULT_MAX_DESCRIPTION = 280;
/** x/token params.allowed_image_schemes default (TUNE). */
export const DEFAULT_IMAGE_SCHEMES: readonly string[] = ['https', 'ipfs'];

export const X_HOSTS = [
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
] as const;
export const TELEGRAM_HOSTS = ['t.me', 'www.t.me'] as const;

const SYMBOL_RE = /^[A-Z0-9]{1,10}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
/** Go unicode.IsGraphic minus Zs: letters, marks, numbers, punctuation, symbols. */
const GRAPHIC_RE = /^[\p{L}\p{M}\p{N}\p{P}\p{S}]$/u;
const SPACE_SEPARATOR_RE = /^\p{Zs}$/u;
/** Hangul fillers and the braille blank render as empty space (x/token invisibleLetters). */
const INVISIBLE_LETTERS = new Set([0x115f, 0x1160, 0x3164, 0xffa0, 0x2800]);

/**
 * Same rule as x/token IsUnsafeRune: only U+0020 is allowed as a space; control (Cc), format (Cf:
 * bidi controls, LRM/RLM, zero-width, BOM), line/paragraph separators, private use, surrogates,
 * unassigned code points, non-ASCII spaces and invisible fillers are refused.
 */
export function isUnsafeCodePoint(cp: number): boolean {
  if (cp === 0x20) return false;
  if (cp === 0xfffd || INVISIBLE_LETTERS.has(cp)) return true;
  if (cp >= 0xd800 && cp <= 0xdfff) return true; // lone surrogate: becomes U+FFFD in UTF-8
  const ch = String.fromCodePoint(cp);
  if (SPACE_SEPARATOR_RE.test(ch)) return true;
  return !GRAPHIC_RE.test(ch);
}

function codePoints(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    // A lone surrogate stays a single unit (and is refused); a pair becomes one code point.
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        out.push(((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000);
        i++;
        continue;
      }
    }
    out.push(c);
  }
  return out;
}

/** Number of characters as the chain counts them (code points, not UTF-16 units or bytes). */
export function charCount(s: string): number {
  return codePoints(s).length;
}

function forbidden(s: string, allowNewline: boolean): string | null {
  for (const cp of codePoints(s)) {
    if (allowNewline && cp === 0x0a) continue;
    if (isUnsafeCodePoint(cp)) {
      return `Forbidden character U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    }
  }
  return null;
}

/** 1–32 characters, no forbidden characters, no leading or trailing space. */
export function validateName(name: string): string | null {
  const bad = forbidden(name, false);
  if (bad) return bad;
  const n = charCount(name);
  if (n < 1) return 'Name is required';
  if (n > MAX_NAME_CHARS) return `Name is ${n} characters, max ${MAX_NAME_CHARS}`;
  if (name.trim() !== name) return 'Remove the leading or trailing space';
  return null;
}

/** `^[A-Z0-9]{1,10}$`. */
export function validateSymbol(symbol: string): string | null {
  if (symbol === '') return 'Ticker is required';
  if (!SYMBOL_RE.test(symbol)) return 'Ticker: 1–10 characters, A–Z and 0–9 only';
  return null;
}

/** Ticker input: upper case, only A–Z and 0–9, at most 10 characters. */
export function normalizeSymbolInput(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, MAX_SYMBOL_CHARS);
}

/** At most `maxLen` characters; newlines allowed, other forbidden characters not. */
export function validateDescription(
  description: string,
  maxLen: number = DEFAULT_MAX_DESCRIPTION,
): string | null {
  const bad = forbidden(description, true);
  if (bad) return bad;
  const n = charCount(description);
  if (n > maxLen) return `Description is ${n} characters, max ${maxLen}`;
  return null;
}

const SCHEME_RE = /^([A-Za-z][A-Za-z0-9+.-]*):/;
/** Bytes Go's url.Parse accepts in a host (net/url shouldEscape, encodeHost mode). */
const HOST_CHARS_RE = /^[A-Za-z0-9\-._~!$&'()*+,;=:[\]<>"%]*$/;

function validEscapes(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '%') continue;
    if (!/^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) return false;
    i += 2;
  }
  return true;
}

/**
 * Mirror of x/token validateURL (Go net/url semantics, not WHATWG): byte length, printable ASCII
 * without spaces, scheme (case-insensitive) from `schemes`, an authority with a host, no userinfo,
 * a numeric port, and the host allowlist when given. `https:x.com` (no `//`) has no host in Go.
 */
export function validateUrl(
  raw: string,
  maxLen: number,
  schemes: readonly string[],
  hosts?: readonly string[],
): string | null {
  if (raw.length > maxLen) return `Longer than ${maxLen} characters`;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c > 0x7e || c <= 0x20) return 'Use plain ASCII without spaces (percent-encode the rest)';
  }
  const m = SCHEME_RE.exec(raw);
  if (!m || !m[1]) return 'Not a link';
  const scheme = m[1].toLowerCase();
  if (!schemes.includes(scheme)) return `Link must start with ${schemes.join(' or ')}://`;
  const rest = raw.slice(m[0].length);
  if (!rest.startsWith('//')) return 'Link has no host';
  // Go unescapes host, path and fragment (an invalid %xx fails Parse), the raw query is kept.
  const hash = rest.indexOf('#');
  const beforeHash = hash === -1 ? rest : rest.slice(0, hash);
  const q = beforeHash.indexOf('?');
  const unescaped =
    (q === -1 ? beforeHash : beforeHash.slice(0, q)) + (hash === -1 ? '' : rest.slice(hash + 1));
  if (!validEscapes(unescaped)) return 'Not a link';
  const end = rest.slice(2).search(/[/?#]/);
  const authority = end === -1 ? rest.slice(2) : rest.slice(2, 2 + end);
  if (authority.includes('@')) return 'Links with a user name are not allowed';
  let host = authority;
  if (host.startsWith('[')) {
    const close = host.indexOf(']');
    if (close === -1) return 'Not a link';
    const port = host.slice(close + 1);
    if (port !== '' && !/^:\d*$/.test(port)) return 'Not a link';
    host = host.slice(1, close);
  } else {
    const colon = host.lastIndexOf(':');
    if (colon !== -1) {
      if (!/^\d*$/.test(host.slice(colon + 1))) return 'Not a link';
      host = host.slice(0, colon);
    }
    if (!HOST_CHARS_RE.test(host)) return 'Not a link';
  }
  if (host === '') return 'Link has no host';
  if (hosts && !hosts.includes(host.toLowerCase())) {
    return `Use a link on ${hosts[0]}`;
  }
  return null;
}

export const validateXLink = (raw: string) =>
  raw === '' ? null : validateUrl(raw, MAX_SOCIAL_BYTES, ['https'], X_HOSTS);
export const validateTelegramLink = (raw: string) =>
  raw === '' ? null : validateUrl(raw, MAX_SOCIAL_BYTES, ['https'], TELEGRAM_HOSTS);
export const validateWebsite = (raw: string) =>
  raw === '' ? null : validateUrl(raw, MAX_SOCIAL_BYTES, ['https']);
export const validateImageUri = (
  raw: string,
  schemes: readonly string[] = DEFAULT_IMAGE_SCHEMES,
) => (raw === '' ? null : validateUrl(raw, MAX_IMAGE_URI_BYTES, schemes));
export const validateImageSha256 = (raw: string) =>
  raw === '' || SHA256_RE.test(raw) ? null : 'Image hash must be 64 lowercase hex characters';

export interface CreateFields {
  name: string;
  symbol: string;
  description: string;
  x: string;
  telegram: string;
  website: string;
  imageUri: string;
  imageSha256: string;
}

export type CreateErrors = Partial<Record<keyof CreateFields, string>>;

export interface TokenRules {
  maxDescriptionLen: number;
  imageSchemes: readonly string[];
}

export const DEFAULT_TOKEN_RULES: TokenRules = {
  maxDescriptionLen: DEFAULT_MAX_DESCRIPTION,
  imageSchemes: DEFAULT_IMAGE_SCHEMES,
};

/** Every field of the deploy form against the chain rules; an empty object means valid. */
export function validateCreate(f: CreateFields, rules: TokenRules = DEFAULT_TOKEN_RULES) {
  const errors: CreateErrors = {};
  const set = (k: keyof CreateFields, e: string | null) => {
    if (e) errors[k] = e;
  };
  set('name', validateName(f.name));
  set('symbol', validateSymbol(f.symbol));
  set('description', validateDescription(f.description, rules.maxDescriptionLen));
  set('x', validateXLink(f.x));
  set('telegram', validateTelegramLink(f.telegram));
  set('website', validateWebsite(f.website));
  set('imageUri', validateImageUri(f.imageUri, rules.imageSchemes));
  set('imageSha256', validateImageSha256(f.imageSha256));
  return errors;
}
