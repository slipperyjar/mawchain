/**
 * Liquidity helpers for the pool pages (P10 §4) on top of the SDK math (`math.amm`, Go bit-exact).
 * Amounts are base-unit bigints; values in DEGEN are decimal strings (02 §1.2). No floats.
 */
import { DENOM } from '@degen/config';
import { baseToDec, fromScaled, mulDec, toScaled } from '@degen/ui';
import { MathError, math, maxWithSlippage, minWithSlippage } from '@degen/sdk';
import type { Activity } from '@degen/types';

export interface PoolReserves {
  denom0: string;
  denom1: string;
  reserve0: string;
  reserve1: string;
  totalShares: string;
}

export type Side = 0 | 1;

const big = (v: string | bigint): bigint => (typeof v === 'bigint' ? v : BigInt(v || '0'));
const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/**
 * The other side of a deposit at the current pool price: typing `amount` of side `side` needs
 * `ceil(amount * r_other / r_side)` of the other side, so the typed side is the binding one.
 */
export function pairedAmount(pool: PoolReserves, side: Side, amount: bigint): bigint {
  const rIn = big(side === 0 ? pool.reserve0 : pool.reserve1);
  const rOther = big(side === 0 ? pool.reserve1 : pool.reserve0);
  if (amount <= 0n || rIn === 0n) return 0n;
  return ceilDiv(amount * rOther, rIn);
}

export interface AddPreview {
  shares: bigint;
  minShares: bigint;
  amount0: bigint;
  amount1: bigint;
  /** share of the pool after the deposit, bps (floor) */
  shareAfterBps: number;
}

/** Shares a deposit of at most (max0, max1) mints, and `min_shares` with the slippage applied. */
export function addPreview(
  pool: PoolReserves,
  max0: bigint,
  max1: bigint,
  slippageBps: number,
  myShares: bigint = 0n,
): AddPreview {
  const q = math.amm.addLiquidityShares(pool.reserve0, pool.reserve1, pool.totalShares, max0, max1);
  const shares = big(q.shares);
  const total = big(pool.totalShares) + shares;
  return {
    shares,
    minShares: big(minWithSlippage(shares, slippageBps)),
    amount0: big(q.amount0),
    amount1: big(q.amount1),
    shareAfterBps: Number(((myShares + shares) * 10_000n) / total),
  };
}

export interface RemovePreview {
  shares: bigint;
  amount0: bigint;
  amount1: bigint;
  min0: bigint;
  min1: bigint;
}

/** What burning `shares` returns, and `min_a` / `min_b` with the slippage applied. */
export function removePreview(
  pool: PoolReserves,
  shares: bigint,
  slippageBps: number,
): RemovePreview {
  const r = math.amm.removeLiquidity(pool.reserve0, pool.reserve1, pool.totalShares, shares);
  const amount0 = big(r.amount0);
  const amount1 = big(r.amount1);
  return {
    shares,
    amount0,
    amount1,
    min0: big(minWithSlippage(amount0, slippageBps)),
    min1: big(minWithSlippage(amount1, slippageBps)),
  };
}

/** Shares for a percentage button: floor, and the whole balance at 100 %. */
export function sharesForPercent(balance: bigint, pct: number): bigint {
  if (pct >= 100) return balance;
  if (pct <= 0) return 0n;
  return (balance * BigInt(Math.trunc(pct))) / 100n;
}

/** What `shares` of the pool are worth on each side right now (floor). */
export function withdrawable(
  pool: PoolReserves,
  shares: bigint,
): { amount0: bigint; amount1: bigint } {
  const s = big(pool.totalShares);
  if (s === 0n || shares <= 0n) return { amount0: 0n, amount1: 0n };
  return { amount0: (shares * big(pool.reserve0)) / s, amount1: (shares * big(pool.reserve1)) / s };
}

/** Pool share in bps (floor). */
export function shareBps(shares: bigint, totalShares: string | bigint): number {
  const s = big(totalShares);
  return s === 0n ? 0 : Number((shares * 10_000n) / s);
}

/**
 * Value of a pair of amounts in whole DEGEN (Dec string). A side in DEGEN counts at face value; a
 * DEGEN pool values the token side at the pool's own spot price, which equals the DEGEN side.
 * Other sides need an indexer price (`priceQuote` per whole token); missing prices give null.
 */
export function valueInQuote(
  pool: Pick<PoolReserves, 'denom0' | 'denom1'>,
  amounts: { amount0: bigint; amount1: bigint },
  decimals: { decimals0: number; decimals1: number },
  prices: { price0: string | null; price1: string | null } = { price0: null, price1: null },
): string | null {
  if (pool.denom0 === DENOM.base) return baseToDec(amounts.amount0 * 2n, DENOM.exponent);
  if (pool.denom1 === DENOM.base) return baseToDec(amounts.amount1 * 2n, DENOM.exponent);
  if (!prices.price0 || !prices.price1) return null;
  const v0 = mulDec(baseToDec(amounts.amount0, decimals.decimals0), prices.price0);
  const v1 = mulDec(baseToDec(amounts.amount1, decimals.decimals1), prices.price1);
  return addDec(v0, v1);
}

/** Sum of two decimal strings, exact to 18 fraction digits. */
export function addDec(a: string, b: string): string {
  return fromScaled(toScaled(a, 18) + toScaled(b, 18), 18);
}

// ---------------------------------------------------------------------------- pool creation

export interface CreatePreview {
  /** LP shares minted to the creator: isqrt(a*b) - MINIMUM_LIQUIDITY */
  shares: bigint;
  totalShares: bigint;
  /** the MINIMUM_LIQUIDITY shares that go to the burn account forever */
  locked: bigint;
}

/** First deposit of a new pool; null when isqrt(a*b) ≤ MINIMUM_LIQUIDITY (ErrInsufficientLiquidity). */
export function createPreview(amountA: bigint, amountB: bigint): CreatePreview | null {
  if (amountA <= 0n || amountB <= 0n) return null;
  try {
    const r = math.amm.initialShares(amountA, amountB);
    return {
      shares: big(r.shares),
      totalShares: big(r.totalShares),
      locked: math.amm.MINIMUM_LIQUIDITY,
    };
  } catch (e) {
    if (e instanceof MathError) return null;
    throw e;
  }
}

/** Slippage helpers re-exported for the forms. */
export { maxWithSlippage, minWithSlippage };

// ---------------------------------------------------------------------------- fee estimate

export interface LiquidityDeposit {
  amount0: bigint;
  amount1: bigint;
  shares: bigint;
  /** the pool-creating deposit (its share price is exactly 1 in invariant units) */
  creation: boolean;
}

/**
 * Deposits of `address` into a pool, read from its indexer activity (`add_liquidity`): the two
 * reserve amounts it paid and the LP shares it received. The creation deposit is recognized by
 * the pool creator and the block time; its amounts are not used (the creation fee may be mixed in).
 */
export function depositsFromActivity(
  activity: readonly Activity[],
  pool: PoolReserves & { lpDenom: string; creator: string; createdAt: number },
  address: string,
): LiquidityDeposit[] {
  const out: LiquidityDeposit[] = [];
  for (const a of activity) {
    if (a.kind !== 'add_liquidity' || !a.success) continue;
    const lp = a.amounts.find((x) => x.denom === pool.lpDenom && x.dir === 'in');
    if (!lp) continue;
    const paid = (d: string) =>
      big(a.amounts.find((x) => x.denom === d && x.dir === 'out')?.amount ?? '0');
    out.push({
      amount0: paid(pool.denom0),
      amount1: paid(pool.denom1),
      shares: big(lp.amount),
      creation: pool.creator === address && a.ts === pool.createdAt,
    });
  }
  return out;
}

/**
 * Accrued swap fees of a position, estimated from the growth of the per-share invariant
 * L = sqrt(r0 * r1) / S. A deposit fixes L at entry (sqrt(a0 * a1) / shares, or exactly 1 for the
 * pool creation); fees make L grow, price moves do not. The fee part of what the position can
 * withdraw now is `1 - L_entry / L_now`. Impermanent loss is not a fee and is not counted; LP
 * shares received by transfer have no entry and make the estimate low.
 */
export function estimateAccruedFees(
  pool: PoolReserves,
  myShares: bigint,
  deposits: readonly LiquidityDeposit[],
): { fee0: bigint; fee1: bigint } | null {
  if (myShares <= 0n || deposits.length === 0) return null;
  let sumRoot = 0n;
  let sumShares = 0n;
  for (const d of deposits) {
    if (d.shares <= 0n) continue;
    sumShares += d.shares;
    sumRoot += d.creation ? d.shares : math.isqrt(d.amount0 * d.amount1);
  }
  const s = big(pool.totalShares);
  if (sumShares === 0n || s === 0n) return null;
  const rootNow = math.isqrt(big(pool.reserve0) * big(pool.reserve1));
  // L_now / L_entry = (rootNow / S) / (sumRoot / sumShares)
  const num = sumShares * rootNow - sumRoot * s;
  const den = sumShares * rootNow;
  if (num <= 0n || den === 0n) return { fee0: 0n, fee1: 0n };
  const w = withdrawable(pool, myShares);
  return { fee0: (w.amount0 * num) / den, fee1: (w.amount1 * num) / den };
}
