/**
 * Account addresses people type or paste (02 §8.1): `maw1…` in either case, or the emoji form.
 * Whatever goes to the chain, into a URL or into an allowlist is the canonical lowercase `maw1…`;
 * the emoji form is for reading and typing only.
 */
import {
  fromEmojiAddress,
  looksLikeEmojiAddress,
  parseAccountInput,
  toEmojiAddress,
} from '@degen/sdk';

/** The canonical `maw1…` of an emoji address in a route param, or null for anything else. */
export function emojiRouteTarget(param: string): string | null {
  if (!looksLikeEmojiAddress(param)) return null;
  try {
    return fromEmojiAddress(param);
  } catch {
    return null;
  }
}

/** Emoji form of an account address; null when the SDK refuses the address. */
export function emojiOf(address: string): string | null {
  try {
    return toEmojiAddress(address);
  } catch {
    return null;
  }
}

/** One account from a typed value (`maw1…` or emoji), canonical; null when it is not one. */
export function accountOf(input: string): string | null {
  try {
    return parseAccountInput(input);
  } catch {
    return null;
  }
}

export interface AccountList {
  /** canonical `maw1…`, unique, in the order typed */
  accounts: string[];
  /** entries that are not wallet addresses, as typed (cut to 80 characters) */
  bad: string[];
  duplicates: number;
}

/**
 * Recipients from a text field: one per line, or separated by commas or semicolons. `maw1…`
 * addresses may also be separated by spaces; an emoji address keeps its spaces (they are ignored
 * inside it), so a copied emoji address with gaps still reads as one.
 */
export function parseAccountList(text: string): AccountList {
  const accounts: string[] = [];
  const seen = new Set<string>();
  const bad: string[] = [];
  let duplicates = 0;
  const chunks = text
    .split(/[\r\n,;]+/)
    .flatMap((chunk) => (looksLikeEmojiAddress(chunk) ? [chunk] : chunk.split(/\s+/)))
    .map((s) => s.trim())
    .filter(Boolean);
  for (const chunk of chunks) {
    const account = accountOf(chunk);
    if (!account) {
      bad.push(chunk.slice(0, 80));
      continue;
    }
    if (seen.has(account)) {
      duplicates++;
      continue;
    }
    seen.add(account);
    accounts.push(account);
  }
  return { accounts, bad, duplicates };
}
