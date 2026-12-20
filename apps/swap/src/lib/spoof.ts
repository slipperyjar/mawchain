/**
 * Symbol spoofing protection (P10 §2): a token whose symbol reads like a verified token's symbol
 * but sits at another address gets the warning "Not the verified {SYMBOL}".
 *
 * Symbols are compared after cleaning (control, bidi and zero-width characters removed), NFKC
 * normalization, upper-casing and folding of common look-alike letters (Cyrillic and Greek
 * capitals that render like Latin ones, and 0/O). The native coin counts as verified, so a
 * token that calls itself DEGEN is flagged too.
 */
import { cleanText } from '@degen/sdk';
import { displaySymbol } from './tokens.ts';

export interface SpoofSubject {
  denom: string;
  symbol: string;
  verified: boolean;
}

/** Look-alikes of Latin capitals (written as escapes: repository text stays ASCII). */
const CONFUSABLES: Record<string, string> = {
  // Cyrillic capitals
  '\u0410': 'A',
  '\u0412': 'B',
  '\u0421': 'C',
  '\u0415': 'E',
  '\u041D': 'H',
  '\u0406': 'I',
  '\u0408': 'J',
  '\u041A': 'K',
  '\u041C': 'M',
  '\u041E': 'O',
  '\u0420': 'P',
  '\u0405': 'S',
  '\u0422': 'T',
  '\u0425': 'X',
  '\u0423': 'Y',
  '\u04AE': 'Y',
  // Greek capitals
  '\u0391': 'A',
  '\u0392': 'B',
  '\u0395': 'E',
  '\u0396': 'Z',
  '\u0397': 'H',
  '\u0399': 'I',
  '\u039A': 'K',
  '\u039C': 'M',
  '\u039D': 'N',
  '\u039F': 'O',
  '\u03A1': 'P',
  '\u03A4': 'T',
  '\u03A5': 'Y',
  '\u03A7': 'X',
  // digits that pass for letters in tickers
  '0': 'O',
};

/** Canonical comparison form of a symbol. */
export function foldSymbol(symbol: string): string {
  const s = cleanText(symbol)
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[\s._-]+/g, '');
  let out = '';
  for (const ch of s) out += CONFUSABLES[ch] ?? ch;
  return out;
}

/** ASCII form of a folded symbol, used to search the indexer for the real token. */
export function asciiSearchTerm(symbol: string): string {
  return foldSymbol(symbol).replace(/[^A-Z0-9]/g, '');
}

/**
 * The warning for `token`, or null. `verified` may hold any tokens: only verified ones at another
 * denom whose folded symbol equals the token's folded symbol count.
 */
export function spoofWarning(
  token: SpoofSubject,
  verified: readonly SpoofSubject[],
): string | null {
  if (token.verified) return null;
  const mine = foldSymbol(token.symbol);
  if (!mine) return null;
  const real = verified.find(
    (v) => v.verified && v.denom !== token.denom && foldSymbol(v.symbol) === mine,
  );
  return real ? `Not the verified ${displaySymbol(real)}` : null;
}
