/**
 * Expected transfer time (shown as an estimate, never a promise). Deposits: the source network's
 * confirmations (EVM) or finality (Solana), then an attester round and a Degen block. Withdrawals:
 * attester signatures over a few Degen blocks, then the relayer's release and its inclusion.
 */
import type { BridgeChain } from '@degen/config';
import type { Direction } from './networks.ts';

/** One attester poll plus vote transactions (attester `POLL_MS` default and two Degen blocks). */
export const ATTEST_ROUND_MS = 15_000;
/** Solana `finalized` lags `processed` by about 32 slots. */
export const SOLANA_FINALITY_SLOTS = 32;
/** Default Degen block time when the network status does not report one yet. */
export const DEGEN_BLOCK_FALLBACK_MS = 2_000;

export function etaMs(dir: Direction, chain: BridgeChain, degenBlockMs: number): number {
  const degen = degenBlockMs > 0 ? degenBlockMs : DEGEN_BLOCK_FALLBACK_MS;
  const sourceFinality =
    chain.kind === 'solana'
      ? SOLANA_FINALITY_SLOTS * chain.blockTimeMs
      : chain.confirmations * chain.blockTimeMs;
  if (dir === 'in') return sourceFinality + ATTEST_ROUND_MS + degen;
  // signatures (attester round), then a release transaction and its own finality
  return ATTEST_ROUND_MS + 2 * degen + sourceFinality + chain.blockTimeMs;
}

/** "about 40 s", "about 2 min", "about 1 h". */
export function formatEta(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `about ${Math.max(5, Math.round(s / 5) * 5)} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `about ${m} min`;
  return `about ${Math.round(m / 60)} h`;
}

/** "in 5 min", "in 3 h 20 min", "now": time until a limit window frees up. */
export function formatWait(ms: number): string {
  if (ms <= 0) return 'now';
  const m = Math.ceil(ms / 60_000);
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `in ${h} h ${rest} min` : `in ${h} h`;
}
