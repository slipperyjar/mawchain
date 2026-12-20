/**
 * Untrusted user text (token names, descriptions, comments, NFT metadata, name records) — 00 §9.6.
 * React escapes HTML; on top of that we strip control, bidi-override and zero-width characters so
 * a name cannot spoof direction, hide characters or break layout. Never use dangerouslySetInnerHTML.
 */

// C0 (except \t \n \r) and C1 controls, ALM, Mongolian vowel separator, zero-width + LRM/RLM,
// line/paragraph separators, bidi embeddings/overrides, word joiner, invisible operators, isolates, BOM.
// Written as escapes on purpose: the source must not contain the invisible characters themselves.
const UNSAFE_RE =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g;

/** Single-line label: unsafe characters removed, whitespace collapsed, optionally clipped. */
export function cleanText(value: string | null | undefined, maxLength?: number): string {
  if (!value) return '';
  const s = value
    .replace(UNSAFE_RE, '')
    .replace(/[\t\n\r]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
  return maxLength !== undefined && [...s].length > maxLength
    ? `${[...s].slice(0, Math.max(0, maxLength - 1)).join('')}…`
    : s;
}

/** Multi-line text (descriptions, comments): keeps \n, max two blank lines in a row. */
export function cleanMultiline(value: string | null | undefined, maxLength?: number): string {
  if (!value) return '';
  const s = value
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return maxLength !== undefined && [...s].length > maxLength
    ? `${[...s].slice(0, Math.max(0, maxLength - 1)).join('')}…`
    : s;
}

/** True when the string carries characters that `cleanText` would remove. */
export function hasUnsafeChars(value: string): boolean {
  UNSAFE_RE.lastIndex = 0;
  const found = UNSAFE_RE.test(value);
  UNSAFE_RE.lastIndex = 0;
  return found;
}

/** Only http(s) URLs without credentials survive; everything else (javascript:, data:, …) → null. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Config URLs with `<placeholder>` parts (chain.json before launch) are not rendered as links. */
export function isPlaceholderUrl(value: string): boolean {
  return /[<>]/.test(value);
}

/** Display host of a URL for link labels: `https://www.example.com/x` → `example.com`. */
export function urlHost(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
