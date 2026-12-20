/**
 * Typed errors and the chain error humanizer (01 §14, 02 §10).
 *
 * Chain errors arrive as `codespace` + numeric `code` (+ raw log). ERROR_CODES maps them to the
 * Go error names (a test checks the table against chain/x/<module>/types/errors.go), HUMANIZED
 * maps names to the English UI texts of 02 §10.
 */
import { CHAIN_ERRORS } from './generated/errors.ts';
import { stripUnsafe } from './text.ts';

/** Base class of every SDK error. `code` is a stable machine-readable identifier. */
export class DegenError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

/** Invalid bech32 address, TA or valoper. */
export class AddressError extends DegenError {}
/** Invalid amount or decimal string. */
export class AmountError extends DegenError {}
/** Input rejected by a msg builder (zod issues are in `issues`). */
export class ValidationError extends DegenError {
  readonly issues: ReadonlyArray<{ path: string; message: string }>;
  constructor(message: string, issues: ReadonlyArray<{ path: string; message: string }> = []) {
    super('INVALID_INPUT', message);
    this.issues = issues;
  }
}
/**
 * Pure math refused the input. `code` is the Go error name of x/amm or x/launchpad
 * (`ErrZeroOutput`, `ErrInsufficientLiquidity`, `ErrOverflow`, …), exactly as in the vectors.
 */
export class MathError extends DegenError {}
/** No route between two denoms, or the curve state does not allow the trade. */
export class RouteError extends DegenError {}
/** Secret envelope malformed, unsupported or not decryptable with the given password. */
export class CryptoError extends DegenError {}
/** Wallet missing, rejected by the user, wrong chain, … */
export class WalletError extends DegenError {}
/** Indexer API error (02 §1.5): `status` is the HTTP status, `code` the API code. */
export class ApiError extends DegenError {
  readonly status: number;
  constructor(status: number, code: string, message: string, options?: { cause?: unknown }) {
    super(code, message, options);
    this.status = status;
  }
}
/** Something did not happen in time (tx inclusion, provider discovery). */
export class TimeoutError extends DegenError {}

/** A transaction failed in CheckTx or DeliverTx. */
export class TxError extends DegenError {
  readonly codespace: string;
  readonly txCode: number;
  readonly rawLog: string;
  readonly txHash: string | null;
  readonly title: string;
  readonly hint: string;
  /** Go error name when known (`ErrSlippage`, …) or the SDK error key (`insufficient funds`). */
  readonly errorName: string | null;
  constructor(p: { codespace: string; code: number; rawLog: string; txHash?: string | null }) {
    const h = humanize(p.codespace, p.code, p.rawLog);
    super(`TX_${p.codespace || 'unknown'}_${p.code}`, `${h.title}: ${h.hint || p.rawLog}`);
    this.codespace = p.codespace;
    this.txCode = p.code;
    this.rawLog = p.rawLog;
    this.txHash = p.txHash ?? null;
    this.title = h.title;
    this.hint = h.hint;
    this.errorName = h.name;
  }
}

/**
 * Error names by codespace and code: every module error of chain/x/<module>/types/errors.go
 * (generated) plus the Cosmos SDK root codes UIs meet in practice.
 */
export const ERROR_CODES: Record<string, Record<number, string>> = {
  ...Object.fromEntries(
    Object.entries(CHAIN_ERRORS).map(([space, codes]) => [
      space,
      Object.fromEntries(Object.entries(codes).map(([code, [name]]) => [code, name])),
    ]),
  ),
  // Cosmos SDK root codespace (types/errors/errors.go) — the codes UIs meet in practice.
  sdk: {
    2: 'tx parse error',
    3: 'invalid sequence',
    4: 'unauthorized',
    5: 'insufficient funds',
    7: 'invalid address',
    8: 'invalid pubkey',
    10: 'invalid coins',
    11: 'out of gas',
    12: 'memo too large',
    13: 'insufficient fee',
    19: 'tx already in mempool',
    20: 'mempool is full',
    21: 'tx too large',
    32: 'account sequence mismatch',
  },
};

/**
 * Registers the error codes of a module that is not part of this SDK version yet. Existing entries are kept
 * unless `override` is set.
 */
export function registerErrorCodes(
  codespace: string,
  codes: Record<number, string>,
  override = false,
): void {
  const cur = (ERROR_CODES[codespace] ??= {});
  for (const [k, v] of Object.entries(codes)) {
    const n = Number(k);
    if (override || cur[n] === undefined) cur[n] = v;
  }
}

/** Go error name of a chain error, or null when the code is unknown. */
export function errorName(codespace: string, code: number): string | null {
  return ERROR_CODES[codespace]?.[code] ?? null;
}

export interface HumanError {
  title: string;
  hint: string;
  /** error name (`launchpad:ErrSlippage` → `ErrSlippage`) or null */
  name: string | null;
}

/** UI texts of 02 §10, keyed `codespace:name`. `—` in 02 is an empty hint. */
export const HUMANIZED: Record<string, { title: string; hint: string }> = {
  'launchpad:ErrSlippage': { title: 'Price moved', hint: 'Increase slippage or retry' },
  'amm:ErrSlippage': { title: 'Price moved', hint: 'Increase slippage or retry' },
  'launchpad:ErrCurveComplete': { title: 'Coin graduated', hint: 'Trading moved to Swap pool' },
  'sdk:insufficient funds': { title: 'Not enough DEGEN', hint: 'Get test DEGEN from the faucet' },
  // 02 §10: the SDK re-sends once by itself (TxManager), so the UI only says it retries.
  'sdk:account sequence mismatch': { title: 'Out of sync', hint: 'Retrying…' },
  'sdk:out of gas': { title: 'Gas too low', hint: 'Retry with higher gas' },
  'nftlaunch:ErrNotAllowlisted': { title: 'Not on allowlist', hint: '' },
  'nftlaunch:ErrWalletLimit': { title: 'Mint limit reached', hint: '' },
  'nftmarket:ErrListingExpired': { title: 'Listing expired', hint: 'Refresh' },
  'bridge:ErrBridgePaused': { title: 'Bridge paused', hint: 'Check status page' },
  'bridge:ErrLimitExceeded': { title: 'Limit reached', hint: 'Try a smaller amount or later' },
  'bridge:ErrAmountTooSmall': {
    title: 'Amount too small',
    hint: 'Check the minimum for this asset',
  },
  'bridge:ErrAssetDisabled': { title: 'Asset not bridging', hint: 'Check status page' },
  'bridge:ErrChainDisabled': { title: 'Network not bridging', hint: 'Check status page' },
  'bridge:ErrInvalidDestAddress': {
    title: 'Invalid destination',
    hint: 'Check the address format of the target network',
  },
  'names:ErrNameTaken': { title: 'Name taken', hint: '' },
  'names:ErrNameExpired': {
    title: 'Name expired',
    hint: 'Register it again once the grace period ends',
  },
  'names:ErrInvalidName': {
    title: 'Invalid name',
    hint: '3–20 characters: a–z, 0–9 and inner hyphens',
  },
  'nftlaunch:ErrPhaseNotActive': { title: 'Mint not live', hint: 'Check the mint schedule' },
  'nftlaunch:ErrSoldOut': { title: 'Sold out', hint: 'Look for it on the market' },
  'nftlaunch:ErrNotTransferable': {
    title: 'Badge is soulbound',
    hint: 'Badges stay with the wallet that earned them',
  },
  'nftmarket:ErrMaxTotalExceeded': {
    title: 'Prices changed',
    hint: 'Refresh and review the total',
  },
  'nftmarket:ErrOfferExpired': { title: 'Offer expired', hint: 'Refresh' },
  'nftmarket:ErrNotOwner': { title: 'Not your NFT', hint: 'Refresh: it may have been sold' },
  'token:ErrSendToTA': {
    title: 'Not a wallet address',
    hint: 'That is a token address. Send to a wallet',
  },
  'token:ErrTaExists': { title: 'Token already exists', hint: 'Retry: a new salt is generated' },
  'token:ErrInvalidMetadata': {
    title: 'Invalid token details',
    hint: 'Check the image link and socials',
  },
  'amm:ErrZeroOutput': { title: 'Amount too small', hint: 'Increase the amount' },
  'launchpad:ErrZeroOutput': { title: 'Amount too small', hint: 'Increase the amount' },
  'amm:ErrInsufficientLiquidity': { title: 'Not enough liquidity', hint: 'Try a smaller amount' },
  'launchpad:ErrInsufficientLiquidity': {
    title: 'Not enough liquidity',
    hint: 'Try a smaller amount',
  },
  'amm:ErrPoolNotFound': { title: 'Route changed', hint: 'Refresh the quote' },
  'amm:ErrInvalidRoute': { title: 'Route changed', hint: 'Refresh the quote' },
  'amm:ErrPoolExists': { title: 'Pool already exists', hint: 'Add liquidity to the existing pool' },
  'amm:ErrDenomOnCurve': {
    title: 'Coin is still on its curve',
    hint: 'Trade it on the curve until it graduates',
  },
  'launchpad:ErrCurveNotFound': { title: 'Coin not found', hint: 'Check the token address' },
  'launchpad:ErrTaSuffix': {
    title: 'Address search failed',
    hint: 'Retry: a new salt is generated',
  },
  'launchpad:ErrDevBuyTooLarge': { title: 'First buy too large', hint: 'Lower your first buy' },
  'launchpad:ErrNothingToClaim': { title: 'Nothing to claim', hint: '' },
};

/** Splits "Err" + PascalCase into words: ErrNameNotFound → "Name not found". */
function nameToTitle(name: string): string {
  const words = name
    .replace(/^Err/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  const lower = words.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Raw log for display: control/bidi/zero-width characters stripped, at most 300 characters. */
export function cleanRawLog(rawLog: string): string {
  const s = stripUnsafe(rawLog, ' ').replace(/\s+/g, ' ').trim();
  return s.length > 300 ? `${s.slice(0, 299)}…` : s;
}

/**
 * `{title, hint}` for a chain error (02 §10). Known names get the texts of 02 §10, other known
 * codes a title derived from the error name, unknown codes a generic title with the cleaned log.
 * An empty codespace with code 0 is not an error and returns an empty title.
 */
export function humanize(codespace: string, code: number, rawLog = ''): HumanError {
  if (code === 0) return { title: '', hint: '', name: null };
  const name = errorName(codespace, code);
  if (name) {
    const known = HUMANIZED[`${codespace}:${name}`];
    if (known) return { ...known, name };
    if (codespace === 'sdk') {
      const t = name.charAt(0).toUpperCase() + name.slice(1);
      return { title: t, hint: cleanRawLog(rawLog), name };
    }
    return { title: nameToTitle(name), hint: '', name };
  }
  // Unknown codespace/code (a module newer than this SDK): matched by name in the log.
  for (const [key, text] of Object.entries(HUMANIZED)) {
    const [cs, n] = key.split(':') as [string, string];
    if (cs === codespace && n.startsWith('Err') && rawLog.includes(nameToTitle(n).toLowerCase())) {
      return { ...text, name: n };
    }
  }
  return { title: 'Transaction failed', hint: cleanRawLog(rawLog), name: null };
}

/** Description (Go `errors.Register` text) of a known error, for matching error messages. */
function descriptions(): Array<{ codespace: string; code: number; desc: string }> {
  const out: Array<{ codespace: string; code: number; desc: string }> = [];
  for (const [codespace, codes] of Object.entries(CHAIN_ERRORS)) {
    for (const [code, [, desc]] of Object.entries(codes))
      out.push({ codespace, code: Number(code), desc });
  }
  for (const [code, desc] of Object.entries(ERROR_CODES.sdk ?? {}))
    out.push({ codespace: 'sdk', code: Number(code), desc });
  // Longest first, so "insufficient liquidity on the curve" wins over "insufficient liquidity".
  return out.sort((x, y) => y.desc.length - x.desc.length);
}
let DESCRIPTIONS: ReturnType<typeof descriptions> | null = null;

/**
 * Finds the chain error inside a message that carries no codespace/code (simulate failures over
 * REST: "failed to execute message; message index: 0: …: curve is complete, …"). Descriptions
 * shared by several modules ("unauthorized") resolve to the first of `prefer` (the modules of the
 * tx's messages), else to the SDK root codespace.
 */
export function parseChainError(
  message: string,
  prefer: readonly string[] = [],
): { codespace: string; code: number } | null {
  DESCRIPTIONS ??= descriptions();
  const m = message.toLowerCase();
  const sdkMismatch = /account sequence mismatch/.exec(m);
  if (sdkMismatch) return { codespace: 'sdk', code: 32 };
  let best: { codespace: string; code: number; desc: string } | null = null;
  for (const d of DESCRIPTIONS) {
    if (!m.includes(d.desc.toLowerCase())) continue;
    if (!best) {
      best = d;
      continue;
    }
    if (d.desc.length < best.desc.length) break;
    const rank = (x: { codespace: string }) => {
      const i = prefer.indexOf(x.codespace);
      return i >= 0 ? i : x.codespace === 'sdk' ? prefer.length : prefer.length + 1;
    };
    if (rank(d) < rank(best)) best = d;
  }
  return best ? { codespace: best.codespace, code: best.code } : null;
}
