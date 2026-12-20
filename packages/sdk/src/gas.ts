/**
 * Gas limits and fees. Limits start from the P02 DeliverTx benchmarks (DECISIONS.md, "Gas"): the
 * ceilings below are the measured gas plus margin, so known messages skip simulate entirely; any
 * other message is simulated once (× 1.3) and cached by its gas key.
 */
import { GAS_PRICE } from '@degen/config';
import { parseDec } from './amount/decimal.ts';
import type { EncodeObject } from './types.ts';

export const GAS_MULTIPLIER_NUM = 13n;
export const GAS_MULTIPLIER_DEN = 10n;

/** Gas ceilings of P02 (`app/defi_gas_test.go` fails above them). UNVERIFIED on a large testnet state. */
export const DEFAULT_GAS: Readonly<Record<string, number>> = {
  '/degen.launchpad.v1.MsgCreate': 250_000,
  '/degen.launchpad.v1.MsgCreate+devbuy': 300_000,
  '/degen.launchpad.v1.MsgBuy': 150_000,
  '/degen.launchpad.v1.MsgBuy:graduation': 400_000,
  '/degen.launchpad.v1.MsgSell': 150_000,
  '/degen.launchpad.v1.MsgClaimCreatorFees': 100_000,
  '/degen.amm.v1.MsgCreatePool': 250_000,
  '/degen.amm.v1.MsgAddLiquidity': 150_000,
  '/degen.amm.v1.MsgRemoveLiquidity': 150_000,
  '/degen.amm.v1.MsgSwapExactIn:1': 150_000,
  '/degen.amm.v1.MsgSwapExactIn:2': 250_000,
  '/degen.amm.v1.MsgSwapExactIn:3': 250_000,
  '/degen.amm.v1.MsgSwapExactOut:1': 150_000,
  '/degen.amm.v1.MsgSwapExactOut:2': 250_000,
  '/degen.amm.v1.MsgSwapExactOut:3': 250_000,
  // P14 (chain/x/bridge/keeper/integration_test.go gasCeilings): a vote costs more when it is the
  // one that mints, so a cache learned from a non-minting vote would run the minting one out of gas.
  '/degen.bridge.v1.MsgSubmitInbound': 250_000,
  '/degen.bridge.v1.MsgSubmitOutboundSig': 150_000,
  '/degen.bridge.v1.MsgBridgeOut': 250_000,
};

/**
 * Cache key of a message list: the type URL plus what changes the gas a lot (hops of a swap,
 * dev buy of a create). `hint` (e.g. "graduation" from the router) is appended to a single msg.
 */
export function gasKeyOf(msgs: readonly EncodeObject[], hint?: string): string {
  const keys = msgs.map((m) => {
    const v = (m.value ?? {}) as Record<string, unknown>;
    if (
      m.typeUrl === '/degen.amm.v1.MsgSwapExactIn' ||
      m.typeUrl === '/degen.amm.v1.MsgSwapExactOut'
    ) {
      return `${m.typeUrl}:${Array.isArray(v.routes) ? v.routes.length : 1}`;
    }
    if (
      m.typeUrl === '/degen.launchpad.v1.MsgCreate' &&
      v.devBuyQuote &&
      String(v.devBuyQuote) !== '0'
    ) {
      return `${m.typeUrl}+devbuy`;
    }
    return m.typeUrl;
  });
  if (hint && keys.length === 1) return `${keys[0]}:${hint}`;
  return keys.join(',');
}

/** Learned gas limits per key, seeded with DEFAULT_GAS. */
export class GasCache {
  private readonly map = new Map<string, number>(Object.entries(DEFAULT_GAS));

  get(key: string): number | undefined {
    return this.map.get(key);
  }

  /** Records a simulate/DeliverTx result: limit = max(known, ceil(gasUsed × 1.3)). */
  learn(key: string, gasUsed: number): number {
    const limit = withMultiplier(gasUsed);
    const next = Math.max(this.map.get(key) ?? 0, limit);
    this.map.set(key, next);
    return next;
  }

  /** Forgets a key after an out-of-gas failure so the next tx simulates again. */
  forget(key: string): void {
    this.map.delete(key);
  }
}

export function withMultiplier(gas: number): number {
  return Number(
    (BigInt(Math.ceil(gas)) * GAS_MULTIPLIER_NUM + GAS_MULTIPLIER_DEN - 1n) / GAS_MULTIPLIER_DEN,
  );
}

/** fee = ceil(gas × gas price) in the gas price denom (00 §9.5: integer math only). */
export function feeForGas(gas: number, gasPrice: { amount: string; denom: string } = GAS_PRICE) {
  const p = parseDec(gasPrice.amount);
  if (!p || p.neg) throw new Error(`bad gas price ${gasPrice.amount}`);
  const scale = 10n ** BigInt(p.frac.length);
  const price = BigInt(p.int + p.frac);
  const amount = (BigInt(gas) * price + scale - 1n) / scale;
  return { amount: [{ denom: gasPrice.denom, amount: amount.toString() }], gas: String(gas) };
}
