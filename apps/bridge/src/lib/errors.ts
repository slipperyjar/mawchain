/**
 * Errors → UI texts. Degen tx errors use the SDK humanizer (02 §10); EVM reverts are matched by
 * DegenBridge error name; Solana program errors by their Anchor code. Raw text is cleaned first.
 */
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from 'viem';
import { ApiError, TxError, WalletError, cleanRawLog } from '@degen/sdk';
import { solana as sol } from '@degen/bridge-kit';
import { BRAND } from '@degen/config';

/** What browsers throw when a request never reaches the server (offline, DNS, CORS, a node down). */
const NETWORK_RE = /failed to fetch|networkerror|load failed|network request failed/i;
const NETWORK_DOWN: UiError = {
  title: 'Network unreachable',
  hint: 'Check your connection, then retry',
};

export interface UiError {
  title: string;
  hint: string;
}

const KNOWN: Record<string, UiError> = {
  Paused: { title: 'Bridge paused', hint: 'Transfers resume when the operators unpause it' },
  EnforcedPause: { title: 'Bridge paused', hint: 'Transfers resume when the operators unpause it' },
  AssetDisabled: { title: 'Asset switched off', hint: 'Deposits of this asset are closed for now' },
  AssetNotEnabled: {
    title: 'Asset switched off',
    hint: 'Deposits of this asset are closed for now',
  },
  AssetNotRegistered: { title: 'Unknown asset', hint: 'This token is not bridged' },
  AmountOutOfRange: {
    title: 'Amount out of range',
    hint: 'Check the minimum and the per-transfer maximum',
  },
  InvalidRecipient: {
    title: 'Bad recipient',
    hint: `The ${BRAND.short} address did not pass the contract check`,
  },
  UseDepositNative: {
    title: 'Wrong deposit path',
    hint: 'Native coins go through the native deposit',
  },
  UnsupportedToken: {
    title: 'Token not supported',
    hint: 'Fee-on-transfer tokens cannot be bridged',
  },
  InvalidAmount: { title: 'Invalid amount', hint: '' },
  DailyLimitExceeded: { title: 'Limit reached', hint: 'Try a smaller amount or later' },
  ConstraintSeeds: { title: 'Another deposit landed first', hint: 'Send it again' },
};

/** Props for the kit's `ErrorState`: the humanized title, and the hint (or a fallback) below it. */
export function errorStateProps(e: unknown, fallback = 'The chain did not answer.') {
  const h = humanizeError(e);
  return { title: h.title, message: h.hint || fallback };
}

/** `custom program error: 0x1770` → 6000 → `Paused`. */
function solanaErrorName(msg: string): string | null {
  const m = /custom program error: 0x([0-9a-f]+)/i.exec(msg) ?? /"Custom":\s*(\d+)/.exec(msg);
  if (!m) return null;
  const code = m[0].includes('0x') ? parseInt(m[1] ?? '', 16) : Number(m[1]);
  if (code === 2006) return 'ConstraintSeeds';
  return sol.programErrorName(code);
}

export function humanizeError(e: unknown): UiError {
  if (e instanceof TxError) return { title: e.title, hint: e.hint };
  if (e instanceof WalletError) return { title: cleanRawLog(e.message), hint: '' };
  if (e instanceof ApiError) return { title: 'Indexer unavailable', hint: cleanRawLog(e.message) };
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError))
      return { title: 'Request rejected', hint: '' };
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName ?? '';
      if (KNOWN[name]) return KNOWN[name];
      if (name) return { title: `Reverted: ${cleanRawLog(name)}`, hint: '' };
    }
    return { title: cleanRawLog(e.shortMessage), hint: '' };
  }
  const msg = e instanceof Error ? e.message : String(e);
  const name = solanaErrorName(msg);
  if (name && KNOWN[name]) return KNOWN[name];
  if (name) return { title: `Program error: ${name}`, hint: '' };
  if (/reject|denied|cancel/i.test(msg) || (e as { code?: number } | null)?.code === 4001)
    return { title: 'Request rejected', hint: '' };
  if (NETWORK_RE.test(msg)) return NETWORK_DOWN;
  return { title: cleanRawLog(msg) || 'Something went wrong', hint: '' };
}
