/**
 * Mint phases on the chain clock (01 §10): a phase is live while `start ≤ block time < end`, an
 * open end means "until sold out". Timers in the UI count against the time of the latest block
 * (`/v1/status.blockTime`, see hooks/useChainClock), never against the device clock alone.
 */
import type { MintPhase, NftCollection } from '@degen/types';

export type PhaseStatus = 'upcoming' | 'live' | 'ended';
export type DropState = 'upcoming' | 'live' | 'ended' | 'sold-out';

/** At most this many NFTs per MsgMint (01 §10). */
export const MAX_MINT_PER_TX = 10;

export function phaseStatus(p: Pick<MintPhase, 'start' | 'end'>, now: number): PhaseStatus {
  if (now < p.start) return 'upcoming';
  if (p.end !== null && now >= p.end) return 'ended';
  return 'live';
}

/** Index of the phase live at `now`, or null (phases never overlap on chain). */
export function activePhaseIndex(phases: readonly MintPhase[], now: number): number | null {
  const p = phases.find((x) => phaseStatus(x, now) === 'live');
  return p ? p.index : null;
}

/** The next phase that has not started yet. */
export function nextPhase(phases: readonly MintPhase[], now: number): MintPhase | null {
  return phases.find((x) => x.start > now) ?? null;
}

/** How stale a block time may be before the mint button stops waiting for the next block. */
export const OPENING_GRACE_MS = 15_000;

/**
 * True while the chain clock says a phase has started but the latest block is still older than
 * its start: a mint is simulated against that block and would fail "mint not live". A stale block
 * time (no status for `OPENING_GRACE_MS`) never holds the button.
 */
export function mintOpening(start: number, blockTime: number | null, now: number): boolean {
  if (blockTime === null || blockTime >= start) return false;
  return now - blockTime < OPENING_GRACE_MS;
}

export function dropState(
  c: Pick<NftCollection, 'phases' | 'minted' | 'maxSupply'>,
  now: number,
): DropState {
  if (c.minted >= c.maxSupply) return 'sold-out';
  if (activePhaseIndex(c.phases, now) !== null) return 'live';
  if (nextPhase(c.phases, now)) return 'upcoming';
  return 'ended';
}

/** The moment the drop state changes next (a timer target), or null. */
export function nextChangeAt(phases: readonly MintPhase[], now: number): number | null {
  let best: number | null = null;
  for (const p of phases) {
    for (const t of [p.start, p.end]) {
      if (t !== null && t > now && (best === null || t < best)) best = t;
    }
  }
  return best;
}

/** `2d 04:11:09`, `04:11:09`, `00:00:00` for the past. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d > 0 ? `${d}d ` : ''}${pad(h)}:${pad(m)}:${pad(s)}`;
}

/**
 * How many the wallet can mint now in one tx: the chain cap per message, the phase's wallet limit
 * (0 = none) minus what the wallet already minted in it, and the remaining supply.
 */
export function maxMintable(p: {
  perWalletLimit: number;
  mintedByMe: number;
  remainingSupply: number;
}): number {
  const byLimit =
    p.perWalletLimit > 0 ? Math.max(0, p.perWalletLimit - p.mintedByMe) : MAX_MINT_PER_TX;
  return Math.max(0, Math.min(MAX_MINT_PER_TX, byLimit, p.remainingSupply));
}

// ------------------------------------------------------------------------------- creator drafts

export interface PhaseDraft {
  name: string;
  /** epoch ms */
  start: number;
  /** epoch ms; null = open-ended (last phase only) */
  end: number | null;
  /** display DEGEN as typed */
  price: string;
  perWalletLimit: number;
  /** allowlist addresses (empty = public) */
  allowlist: string[];
}

export interface PhaseIssue {
  index: number;
  message: string;
}

/**
 * The chain's phase rules (01 §10) checked before signing: 1–10 phases, names 1–32 characters,
 * sorted by start, non-overlapping, only the last without an end, and the first one in the future
 * (a started phase locks MsgUpdatePhases and starts minting at once).
 */
export function validatePhases(
  phases: readonly PhaseDraft[],
  now: number,
  priceOk: (price: string) => boolean,
): PhaseIssue[] {
  const out: PhaseIssue[] = [];
  if (phases.length === 0) out.push({ index: -1, message: 'Add at least one phase' });
  if (phases.length > 10) out.push({ index: -1, message: 'At most 10 phases' });
  phases.forEach((p, i) => {
    const name = p.name.trim();
    if (name.length < 1 || name.length > 32)
      out.push({ index: i, message: 'Name must be 1–32 characters' });
    if (!Number.isFinite(p.start)) out.push({ index: i, message: 'Set a start time' });
    if (i === 0 && Number.isFinite(p.start) && p.start <= now)
      out.push({ index: i, message: 'The first phase must start in the future' });
    if (p.end !== null && Number.isFinite(p.start) && p.end <= p.start)
      out.push({ index: i, message: 'End must be after start' });
    if (p.end === null && i !== phases.length - 1)
      out.push({ index: i, message: 'Only the last phase can be open-ended' });
    const prev = phases[i - 1];
    if (prev && prev.end !== null && p.start < prev.end)
      out.push({ index: i, message: 'Starts before the previous phase ends' });
    if (!priceOk(p.price)) out.push({ index: i, message: 'Enter a price (0 for a free mint)' });
    if (!Number.isInteger(p.perWalletLimit) || p.perWalletLimit < 0)
      out.push({ index: i, message: 'Wallet limit must be 0 or more' });
  });
  return out;
}

/** `<input type="datetime-local">` value ↔ epoch ms in the device time zone. */
export function toLocalInput(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(v: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return Number.NaN;
  return new Date(v).getTime();
}
