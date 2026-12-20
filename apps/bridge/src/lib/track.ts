/**
 * Transfer tracker (`/tx/:id`): ids and steps (pure).
 *
 * Ids:
 *   `in.{chain}.{originTx}.{eventIndex}`  a deposit, keyed like x/bridge inbound votes (01 §12)
 *   `out.{outboundId}`                    a withdrawal by its x/bridge id
 *   `burn.{degenTxHash}`                  a withdrawal by its Degen tx (resolved to `out.{id}`)
 */
import type { BridgeChainKind } from '@degen/config';

export type TrackId =
  | { dir: 'in'; chain: string; tx: string; index: number }
  | { dir: 'out'; id: bigint }
  | { dir: 'burn'; hash: string };

const U64_MAX = (1n << 64n) - 1n;
const CHAIN_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const EVM_TX_RE = /^0x[0-9a-f]{64}$/;
const SOLANA_SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const HASH_RE = /^[0-9A-F]{64}$/;

export function trackPath(t: TrackId): string {
  if (t.dir === 'in') return `in.${t.chain}.${t.tx}.${t.index}`;
  if (t.dir === 'out') return `out.${t.id.toString()}`;
  return `burn.${t.hash}`;
}

/** Parses a tracker id; anything malformed is null (the page shows "not found"). */
export function parseTrackId(raw: string): TrackId | null {
  const s = raw.trim();
  const parts = s.split('.');
  if (parts[0] === 'in' && parts.length === 4) {
    const [, chain = '', tx = '', idx = ''] = parts;
    if (!CHAIN_RE.test(chain)) return null;
    const lower = tx.toLowerCase();
    const txOk = EVM_TX_RE.test(lower) ? lower : SOLANA_SIG_RE.test(tx) ? tx : null;
    if (!txOk || !/^\d{1,10}$/.test(idx)) return null;
    const index = Number(idx);
    if (index > 0xffff_ffff) return null;
    return { dir: 'in', chain, tx: txOk, index };
  }
  if (parts[0] === 'out' && parts.length === 2) {
    const id = parts[1] ?? '';
    if (!/^\d{1,20}$/.test(id)) return null;
    const v = BigInt(id);
    return v > 0n && v <= U64_MAX ? { dir: 'out', id: v } : null;
  }
  if (parts[0] === 'burn' && parts.length === 2) {
    const hash = (parts[1] ?? '').toUpperCase();
    return HASH_RE.test(hash) ? { dir: 'burn', hash } : null;
  }
  return null;
}

export type StepState = 'done' | 'active' | 'todo' | 'failed';

export interface Step {
  key: string;
  label: string;
  state: StepState;
  detail?: string | undefined;
}

/** What the tracker knows about a deposit. */
export interface InboundProgress {
  kind: BridgeChainKind;
  /** the origin transaction: not found yet, included, reverted */
  origin: 'unknown' | 'included' | 'failed';
  /** EVM: blocks on top of the deposit block, counting it; Solana: 0 processed, 1 confirmed, 2 finalized */
  confirmations: number;
  /** EVM: blocks attesters wait for; Solana: 2 (finalized) */
  required: number;
  /** x/bridge state: null before the first vote */
  votes: number | null;
  threshold: number | null;
  status: 'pending' | 'queued' | 'minted' | null;
  /** the Degen side refused or disputed the deposit (conflicting votes) */
  conflict?: boolean;
}

/** `Deposit sent → Confirmations (n/N) → Attested (k/M) → Minted` (P14 §6). */
export function inboundSteps(p: InboundProgress): Step[] {
  const sent: Step = {
    key: 'sent',
    label: 'Deposit sent',
    state: p.origin === 'failed' ? 'failed' : p.origin === 'included' ? 'done' : 'active',
    detail: p.origin === 'failed' ? 'The deposit transaction reverted' : undefined,
  };
  const final = p.status !== null || p.confirmations >= p.required;
  const confLabel =
    p.kind === 'solana'
      ? `Finality (${['processed', 'confirmed', 'finalized'][Math.min(p.confirmations, 2)] ?? 'processed'})`
      : `Confirmations (${Math.min(p.confirmations, p.required)}/${p.required})`;
  const conf: Step = {
    key: 'confirmations',
    label: confLabel,
    state: sent.state !== 'done' ? 'todo' : final ? 'done' : 'active',
  };
  const attestedDone = p.status === 'queued' || p.status === 'minted';
  const attested: Step = {
    key: 'attested',
    label: p.threshold !== null ? `Attested (${p.votes ?? 0}/${p.threshold})` : 'Attested',
    state: p.conflict
      ? 'failed'
      : attestedDone
        ? 'done'
        : conf.state === 'done'
          ? 'active'
          : 'todo',
    detail: p.conflict ? 'Attesters disagree on this deposit: an operator reviews it' : undefined,
  };
  const minted: Step = {
    key: 'minted',
    label: 'Minted',
    state: p.status === 'minted' ? 'done' : p.status === 'queued' ? 'active' : 'todo',
    detail:
      p.status === 'queued'
        ? 'Queued: the asset hit its 24 h limit. The mint lands when the window frees up'
        : undefined,
  };
  return [sent, conf, attested, minted];
}

/** What the tracker knows about a withdrawal. */
export interface OutboundProgress {
  /** the Degen burn tx: waiting for inclusion, included (outbound exists), failed */
  burn: 'pending' | 'done' | 'failed';
  signatures: number;
  threshold: number;
  signed: boolean;
  /** released on the target network; null while unknown */
  released: boolean | null;
}

/** `Burned → Signed (k/M) → Released` (P14 §6). */
export function outboundSteps(p: OutboundProgress): Step[] {
  const burned: Step = {
    key: 'burned',
    label: 'Burned',
    state: p.burn === 'done' ? 'done' : p.burn === 'failed' ? 'failed' : 'active',
    detail:
      p.burn === 'failed' ? 'The withdrawal transaction failed: nothing was burned' : undefined,
  };
  const signed: Step = {
    key: 'signed',
    label: `Signed (${Math.min(p.signatures, p.threshold)}/${p.threshold})`,
    state: burned.state !== 'done' ? 'todo' : p.signed || p.released ? 'done' : 'active',
  };
  const released: Step = {
    key: 'released',
    label: 'Released',
    state: p.released ? 'done' : signed.state === 'done' ? 'active' : 'todo',
  };
  return [burned, signed, released];
}

export const isFinished = (steps: readonly Step[]): boolean =>
  steps.length > 0 && steps.every((s) => s.state === 'done');

export const isFailed = (steps: readonly Step[]): boolean =>
  steps.some((s) => s.state === 'failed');
