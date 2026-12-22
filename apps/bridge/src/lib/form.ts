/**
 * Bridge form checks (pure). Amounts are integer base units (`BigInt`) end to end; the chain and
 * the contracts check everything again, these checks only stop doomed transactions early and keep
 * a user from sending to an address of the wrong network.
 */
import { isAddress as isSolanaAddress } from '@solana/kit';
import { getAddress, isAddress as isHexAddress } from 'viem';
import type { BridgeChain, BridgeChainKind } from '@degen/config';
import { BECH32, BRAND } from '@degen/config';
import {
  addressKind,
  formatAmount,
  fromEmojiAddress,
  looksLikeEmojiAddress,
  moduleAccountName,
  parseAmountInput,
} from '@degen/sdk/core';
import type { AssetInfo, Direction } from './networks.ts';

export type AddressFamily = 'degen' | 'evm' | 'solana';

/** Which network an address string looks like it belongs to (null: none). */
export function addressFamily(s: string): AddressFamily | null {
  const v = s.trim();
  if (!v) return null;
  if (v.toLowerCase().startsWith(`${BECH32.accAddr}1`)) return 'degen';
  if (/^0x[0-9a-fA-F]{40}$/.test(v)) return 'evm';
  if (isSolanaAddress(v)) return 'solana';
  return null;
}

/** The chain's own account prefix as people type it: `maw1…`. */
const ACC = `${BECH32.accAddr}1…`;

const FAMILY_NAME: Record<AddressFamily, string> = {
  degen: `a ${BRAND.short} address`,
  evm: 'an EVM address',
  solana: 'a Solana address',
};

export type RecipientCheck =
  { ok: true; address: string; note: string | null } | { ok: false; error: string };

const MODULE_ACCOUNT_ERROR = `This is a protocol account of the chain, not a wallet. Enter your ${ACC} wallet`;

/** Sentinels that would burn funds: the zero address and the native-asset key. */
const EVM_ZERO = '0x0000000000000000000000000000000000000000';
const SOLANA_SYSTEM = '11111111111111111111111111111111';

/**
 * The destination address of a transfer. Deposits need an account on this chain (`maw1…`, 20
 * bytes, or its emoji address, 02 §8.1; a name is resolved before this check). Withdrawals need an
 * address of the target network: EVM addresses are normalized to EIP-55 (x/bridge refuses
 * all-lower hex), a wrong mixed-case checksum is refused; Solana addresses must decode to 32 bytes.
 * An emoji address typed for a withdrawal is named as what it is, not as a malformed EVM address.
 */
export function checkRecipient(dir: Direction, chain: BridgeChain, raw: string): RecipientCheck {
  const v = raw.trim();
  if (!v) return { ok: false, error: 'Enter the recipient address' };
  const family = addressFamily(v);
  if (dir === 'in') {
    if (looksLikeEmojiAddress(v)) {
      let address: string;
      try {
        address = fromEmojiAddress(v);
      } catch {
        return { ok: false, error: 'That emoji address has a typo or belongs to another network' };
      }
      if (moduleAccountName(address)) return { ok: false, error: MODULE_ACCOUNT_ERROR };
      return { ok: true, address, note: `Emoji address → ${address}` };
    }
    if (family === 'degen' && addressKind(v) === 'account') {
      // A module account is a 20-byte address without a key: the chain cannot mint to it, and the
      // deposit would stay locked on the other network.
      if (moduleAccountName(v)) return { ok: false, error: MODULE_ACCOUNT_ERROR };
      return { ok: true, address: v, note: null };
    }
    if (family === 'degen')
      return { ok: false, error: `This is a token address, not a wallet. Enter a ${ACC} wallet` };
    if (family)
      return {
        ok: false,
        error: `This is ${FAMILY_NAME[family]}. Enter a ${BRAND.short} wallet (${ACC})`,
      };
    return { ok: false, error: `Not a ${BRAND.short} address (${ACC})` };
  }
  if (looksLikeEmojiAddress(v))
    return {
      ok: false,
      error: `This is a ${BRAND.short} emoji address; the destination is ${chain.name}`,
    };
  const want: BridgeChainKind = chain.kind;
  if (family && family !== want)
    return {
      ok: false,
      error: `This is ${FAMILY_NAME[family]}; the destination is ${chain.name}`,
    };
  if (want === 'evm') {
    if (family !== 'evm' || !isHexAddress(v, { strict: false }))
      return { ok: false, error: `Not an EVM address (0x…, 40 hex characters)` };
    const mixed = /[a-f]/.test(v.slice(2)) && /[A-F]/.test(v.slice(2));
    const checksummed = getAddress(v);
    if (mixed && checksummed !== v)
      return { ok: false, error: 'Checksum mismatch: check the address' };
    if (checksummed === EVM_ZERO) return { ok: false, error: 'The zero address burns funds' };
    if (chain.bridgeAddress && checksummed === chain.bridgeAddress)
      return { ok: false, error: 'That is the bridge contract, not a wallet' };
    return {
      ok: true,
      address: checksummed,
      note: mixed ? null : 'Converted to the checksummed form',
    };
  }
  if (family !== 'solana') return { ok: false, error: 'Not a Solana address (base58, 32 bytes)' };
  if (v === SOLANA_SYSTEM) return { ok: false, error: 'The system address burns funds' };
  if (chain.bridgeAddress && v === chain.bridgeAddress)
    return { ok: false, error: 'That is the bridge program, not a wallet' };
  return { ok: true, address: v, note: null };
}

/** Limits of an asset as the chain reports them (x/bridge params + the rolling window). */
export interface AssetLimits {
  enabled: boolean;
  min: bigint;
  maxPerTx: bigint;
  dailyLimit: bigint;
  /** room left in the rolling 24 h window; null while unknown */
  remaining: bigint | null;
  /** when the oldest window entry expires (ms), if any */
  nextRelease: number | null;
}

export interface AmountInput {
  dir: Direction;
  asset: AssetInfo;
  text: string;
  limits: AssetLimits | null;
  /** spendable balance on the source side; null while unknown or not connected */
  balance: bigint | null;
}

export type AmountCheck =
  | { ok: true; amount: bigint; queued: boolean; warning: string | null }
  | { ok: false; amount: bigint | null; error: string | null };

const fmt = (v: bigint, a: AssetInfo) => `${formatAmount(v, a.decimals)} ${a.symbol}`;

/**
 * The amount of a transfer. Over the remaining daily window a deposit still goes through: x/bridge
 * queues the mint until the window frees up. A withdrawal over it is refused by the chain.
 */
export function checkAmount(i: AmountInput): AmountCheck {
  const text = i.text.trim();
  if (!text) return { ok: false, amount: null, error: null };
  const amount = parseAmountInput(text, i.asset.decimals);
  if (amount === null) return { ok: false, amount: null, error: 'Enter a valid amount' };
  if (amount <= 0n) return { ok: false, amount, error: 'Enter an amount above zero' };
  const l = i.limits;
  if (l && !l.enabled && i.dir === 'in')
    return { ok: false, amount, error: `${i.asset.symbol} deposits are switched off` };
  if (l && amount < l.min) return { ok: false, amount, error: `Minimum is ${fmt(l.min, i.asset)}` };
  if (l && amount > l.maxPerTx)
    return { ok: false, amount, error: `Maximum per transfer is ${fmt(l.maxPerTx, i.asset)}` };
  if (i.balance !== null && amount > i.balance)
    return { ok: false, amount, error: `Not enough ${i.asset.symbol}` };
  if (l && l.remaining !== null && amount > l.remaining) {
    if (i.dir === 'out')
      return {
        ok: false,
        amount,
        error: `Over today's limit: ${fmt(l.remaining, i.asset)} left`,
      };
    return {
      ok: true,
      amount,
      queued: true,
      warning: `Over today's limit (${fmt(l.remaining, i.asset)} left): the mint waits in a queue until the 24 h window frees up`,
    };
  }
  return { ok: true, amount, queued: false, warning: null };
}

/**
 * Native coin kept back by MAX for the source network's fees (TUNE): EVM gas of an approve-free
 * native deposit, Solana fee plus the rent of the deposit receipt account.
 */
export const GAS_RESERVE: Record<BridgeChainKind, bigint> = {
  evm: 1_000_000_000_000_000n, // 0.001 ETH
  solana: 10_000_000n, // 0.01 SOL
};

/** The MAX button: the whole balance, minus the fee reserve for native deposits, capped by max per tx. */
export function maxAmount(
  dir: Direction,
  chainKind: BridgeChainKind,
  asset: AssetInfo,
  balance: bigint | null,
  limits: AssetLimits | null,
): bigint | null {
  if (balance === null) return null;
  let v = balance;
  if (dir === 'in' && asset.native) v -= GAS_RESERVE[chainKind];
  if (limits && v > limits.maxPerTx) v = limits.maxPerTx;
  if (dir === 'out' && limits && limits.remaining !== null && v > limits.remaining)
    v = limits.remaining;
  return v > 0n ? v : 0n;
}
