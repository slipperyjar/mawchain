/**
 * Allowlists (P15 §3–§4, 01 §10): CSV parsing for the creator (`maw1…` or emoji addresses, 02 §8.1,
 * stored as the canonical `maw1…`), and the
 * proof for a minter. The tree and proofs are the SDK's (`@degen/sdk/merkle`), bit-for-bit with the
 * chain (`merkle.json` vector). Before a mint the UI rebuilds the root from the published list and
 * compares it with the root stored on chain: a list that does not match is never used.
 */
import { buildTree, looksLikeEmojiAddress, proof, toHex, verify } from '@degen/sdk';
import { accountOf } from './accounts';

export interface ParsedAllowlist {
  /** sorted, unique wallet accounts */
  addresses: string[];
  invalid: Array<{ line: number; value: string }>;
  duplicates: number;
}

const MAX_SHOWN = 64;

/**
 * One address per line, or CSV whose cell holding `maw1…` or an emoji address is taken (an
 * `address` header column is preferred). Blank lines, `#` comments and a header row are skipped.
 * Every address is stored canonical, so the root matches whichever form the creator pasted.
 */
export function parseAllowlistCsv(text: string): ParsedAllowlist {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let col = -1;
  const set = new Set<string>();
  const invalid: ParsedAllowlist['invalid'] = [];
  let duplicates = 0;
  rows.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^["']|["']$/g, ''));
    if (i === 0 || col === -1) {
      const h = cells.findIndex((c) => /^(address|wallet)$/i.test(c));
      if (h >= 0) {
        col = h;
        return;
      }
    }
    const value =
      col >= 0
        ? (cells[col] ?? '')
        : (cells.find((c) => /^[a-z]+1/i.test(c) || looksLikeEmojiAddress(c)) ?? cells[0] ?? '');
    const account = accountOf(value);
    if (!account) {
      if (invalid.length < MAX_SHOWN) invalid.push({ line: i + 1, value: value.slice(0, 80) });
      return;
    }
    if (set.has(account)) duplicates++;
    else set.add(account);
  });
  return { addresses: [...set].sort(), invalid, duplicates };
}

/** Merkle root (hex) of a list, as `MsgCreateCollection.phases[].merkle_root`. */
export function allowlistRoot(addresses: readonly string[]): string {
  return buildTree(addresses).rootHex;
}

export type AllowlistCheck =
  | { status: 'listed'; proof: Uint8Array[] }
  | { status: 'not-listed' }
  | { status: 'root-mismatch'; expected: string; actual: string };

/**
 * Proof of `address` from a published list, checked against the on-chain root first.
 * `chainRoot` is the phase's `merkle_root` (bytes or hex).
 */
export function checkAllowlist(
  addresses: readonly string[],
  chainRoot: Uint8Array | string,
  address: string,
): AllowlistCheck {
  const expected = typeof chainRoot === 'string' ? chainRoot.toLowerCase() : toHex(chainRoot);
  const tree = buildTree(addresses);
  if (tree.rootHex !== expected) return { status: 'root-mismatch', expected, actual: tree.rootHex };
  const p = proof(tree, address);
  if (!p || !verify(tree.root, address, p)) return { status: 'not-listed' };
  return { status: 'listed', proof: p };
}
