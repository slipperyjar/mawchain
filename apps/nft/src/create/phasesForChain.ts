/**
 * Phase drafts → the `phases` of MsgCreateCollection / MsgUpdatePhases, and the allowlists to
 * publish first (02 §7) so minters can find them by the on-chain root.
 */
import { allowlistRoot } from '../lib/allowlist';
import { parseDegen } from '../lib/money';
import type { PhaseDraft } from '../lib/phases';

export interface ChainPhaseInput {
  name: string;
  start: number;
  end?: number;
  price: bigint;
  perWalletLimit: number;
  merkleRoot?: string;
}

export function phasesForChain(drafts: readonly PhaseDraft[]): ChainPhaseInput[] {
  return drafts.map((d) => {
    const price = parseDegen(d.price);
    if (price === null || price < 0n) throw new Error(`Phase "${d.name}": invalid price`);
    return {
      name: d.name.trim(),
      start: d.start,
      end: d.end ?? undefined,
      price,
      perWalletLimit: d.perWalletLimit,
      merkleRoot: d.allowlist.length ? allowlistRoot(d.allowlist) : undefined,
    };
  });
}

/** Unique allowlists of the drafts, in phase order (POST /media/collection `allowlists`). */
export function allowlistsToPublish(drafts: readonly PhaseDraft[]): Array<{ addresses: string[] }> {
  const seen = new Set<string>();
  const out: Array<{ addresses: string[] }> = [];
  for (const d of drafts) {
    if (!d.allowlist.length) continue;
    const root = allowlistRoot(d.allowlist);
    if (seen.has(root)) continue;
    seen.add(root);
    out.push({ addresses: [...d.allowlist] });
  }
  return out;
}

/** Every root the chain will store must be one the media service published. */
export function missingRoots(
  phases: readonly ChainPhaseInput[],
  published: ReadonlyArray<{ root: string }>,
): string[] {
  const have = new Set(published.map((p) => p.root));
  return phases.flatMap((p) => (p.merkleRoot && !have.has(p.merkleRoot) ? [p.merkleRoot] : []));
}
