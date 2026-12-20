/**
 * Allowlist merkle trees, bit-for-bit with chain/x/nftlaunch/types/merkle.go (01 §10):
 *
 *   leaf = sha256("<codename>-allowlist:" + bech32_address)
 *   node = sha256(min(a, b) || max(a, b))   // bytewise sorted pair
 *
 * The tree is built over sorted, deduplicated leaves; an odd node at the end of a level is promoted
 * unchanged. A proof is the sibling list from the leaf up (no left/right flags).
 */
import { CHAIN } from '@degen/config';
import { sha256 } from '@noble/hashes/sha2.js';
import { compareBytes, concatBytes, equalBytes, fromHex, toHex, utf8Encode } from './bytes.ts';
import { ValidationError } from './errors.ts';

export const HASH_LENGTH = 32;
/** MsgMint.merkle_proof bound on chain: enough for 2^32 leaves. */
export const MAX_PROOF_LENGTH = 32;
export const ALLOWLIST_LEAF_PREFIX = `${CHAIN.codename}-allowlist:`;

export interface MerkleTree {
  /** levels[0] are the sorted unique leaves, the last level holds the root. */
  readonly levels: readonly (readonly Uint8Array[])[];
  readonly root: Uint8Array;
  readonly rootHex: string;
  readonly size: number;
}

/** sha256(prefix + address) for a bech32 address string (taken as is, like the chain). */
export function leaf(address: string): Uint8Array {
  return sha256(utf8Encode(ALLOWLIST_LEAF_PREFIX + address));
}

/** sha256(min(a, b) || max(a, b)). */
export function hashPair(a: Uint8Array, b: Uint8Array): Uint8Array {
  return compareBytes(a, b) > 0 ? sha256(concatBytes(b, a)) : sha256(concatBytes(a, b));
}

/** Builds a tree over raw 32-byte leaves (sorted and deduplicated first). */
export function buildTreeFromLeaves(leaves: readonly Uint8Array[]): MerkleTree {
  if (leaves.length === 0) throw new ValidationError('merkle tree needs at least one leaf');
  for (const l of leaves) {
    if (l.length !== HASH_LENGTH)
      throw new ValidationError(`merkle leaf must be ${HASH_LENGTH} bytes`);
  }
  const sorted = [...leaves].sort(compareBytes);
  let level: Uint8Array[] = [];
  for (const l of sorted) {
    const prev = level[level.length - 1];
    if (!prev || !equalBytes(prev, l)) level.push(l);
  }
  const levels: Uint8Array[][] = [level];
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i] as Uint8Array;
      const right = level[i + 1];
      next.push(right ? hashPair(left, right) : left);
    }
    levels.push(next);
    level = next;
  }
  // At least one leaf (checked above), so every level has a first node.
  const root = level[0] as Uint8Array;
  return { levels, root, rootHex: toHex(root), size: (levels[0] as Uint8Array[]).length };
}

/** Builds the allowlist tree of a list of bech32 addresses. */
export function buildTree(addresses: readonly string[]): MerkleTree {
  return buildTreeFromLeaves(addresses.map(leaf));
}

function indexOfLeaf(tree: MerkleTree, l: Uint8Array): number {
  const leaves = tree.levels[0] ?? [];
  let lo = 0;
  let hi = leaves.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const c = compareBytes(leaves[mid] as Uint8Array, l);
    if (c === 0) return mid;
    if (c < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** Sibling path of a raw leaf, or null when the leaf is not in the tree. */
export function proofForLeaf(tree: MerkleTree, l: Uint8Array): Uint8Array[] | null {
  let idx = indexOfLeaf(tree, l);
  if (idx < 0) return null;
  const proof: Uint8Array[] = [];
  for (const level of tree.levels.slice(0, -1)) {
    const sib = level[idx ^ 1];
    if (sib) proof.push(sib);
    idx = Math.floor(idx / 2);
  }
  return proof;
}

/** Proof of an address (the MsgMint.merkle_proof value), or null when it is not allowlisted. */
export function proof(tree: MerkleTree, address: string): Uint8Array[] | null {
  return proofForLeaf(tree, leaf(address));
}

/** Proof as hex strings (for JSON files, the allowlist builder UI and the API). */
export function proofHex(tree: MerkleTree, address: string): string[] | null {
  return proof(tree, address)?.map(toHex) ?? null;
}

/** Whether proof links leaf to root. Accepts raw bytes or hex strings. */
export function verify(
  root: Uint8Array | string,
  leafOrAddress: Uint8Array | string,
  proofPath: readonly (Uint8Array | string)[],
): boolean {
  if (proofPath.length > MAX_PROOF_LENGTH) return false;
  const r = typeof root === 'string' ? fromHex(root) : root;
  let h = typeof leafOrAddress === 'string' ? leaf(leafOrAddress) : leafOrAddress;
  for (const p of proofPath) {
    const sib = typeof p === 'string' ? fromHex(p) : p;
    if (sib.length !== HASH_LENGTH) return false;
    h = hashPair(h, sib);
  }
  return equalBytes(h, r);
}
