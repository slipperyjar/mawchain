/**
 * BIP39 seed phrases (01 §2.2): 12 or 24 English words. Generation uses the platform CSPRNG
 * through @scure/bip39; nothing here logs, stores or sends the phrase.
 */
import { generateMnemonic, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { VERIFY_WORD_COUNT } from './constants.ts';

export type WordCount = 12 | 24;

export function createMnemonic(words: WordCount = 12): string {
  return generateMnemonic(wordlist, words === 24 ? 256 : 128);
}

/** Lower-case, single spaces, no leading or trailing whitespace. */
export function normalizeMnemonic(input: string): string {
  return input.normalize('NFKD').trim().toLowerCase().split(/\s+/).join(' ');
}

export function isValidMnemonic(input: string): boolean {
  const words = normalizeMnemonic(input).split(' ');
  if (words.length !== 12 && words.length !== 24) return false;
  return validateMnemonic(words.join(' '), wordlist);
}

/** Words that are not in the BIP39 English list (for inline import errors). */
export function unknownWords(input: string): string[] {
  const set = new Set(wordlist);
  return normalizeMnemonic(input)
    .split(' ')
    .filter((w) => w !== '' && !set.has(w));
}

/** Whether `word` is in the BIP39 English list. */
export function isBip39Word(word: string): boolean {
  return wordlist.includes(word.trim().toLowerCase());
}

function randomInt(maxExclusive: number): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    const v = buf[0] ?? 0;
    if (v < limit) return v % maxExclusive;
  }
}

/** Distinct random 0-based word positions to verify, sorted ascending. */
export function pickVerifyPositions(wordCount: number, count = VERIFY_WORD_COUNT): number[] {
  const picked = new Set<number>();
  while (picked.size < Math.min(count, wordCount)) picked.add(randomInt(wordCount));
  return [...picked].sort((a, b) => a - b);
}

/** Checks the user's answers for the picked positions (case and whitespace insensitive). */
export function checkVerifyWords(
  mnemonic: string,
  answers: Readonly<Record<number, string>>,
): boolean {
  const words = normalizeMnemonic(mnemonic).split(' ');
  const entries = Object.entries(answers);
  return (
    entries.length > 0 &&
    entries.every(([pos, word]) => words[Number(pos)] === word.trim().toLowerCase())
  );
}
