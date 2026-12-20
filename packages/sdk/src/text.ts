/**
 * Untrusted user text (token names and symbols, descriptions, NFT metadata, name records, memos):
 * strip control, bidi-override and zero-width characters (00 §9.6). Same rules as
 * `@degen/ui` sanitize, so decoded summaries are safe to render as plain text.
 */

// C0 (except \t \n \r) and C1 controls, ALM, Mongolian vowel separator, zero-width + LRM/RLM,
// line/paragraph separators, bidi embeddings/overrides, word joiner, invisible operators, isolates, BOM.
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
  const chars = [...s];
  return maxLength !== undefined && chars.length > maxLength
    ? `${chars.slice(0, Math.max(0, maxLength - 1)).join('')}…`
    : s;
}

/** True when the string carries characters that `cleanText` would remove. */
export function hasUnsafeChars(value: string): boolean {
  UNSAFE_RE.lastIndex = 0;
  const found = UNSAFE_RE.test(value);
  UNSAFE_RE.lastIndex = 0;
  return found;
}

/** Replaces unsafe characters (controls included) with `replacement`. */
export function stripUnsafe(value: string, replacement = ''): string {
  return value.replace(UNSAFE_RE, replacement);
}
