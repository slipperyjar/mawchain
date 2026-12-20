/**
 * Constant-product pool math of x/amm (01 §7), bit for bit with chain/x/amm/types/math.go and
 * checked against packages/config/vectors/amm.json. Everything the pool pays out rounds down,
 * everything the user pays in rounds up. Errors are MathError with the Go error name as `code`.
 */
import { MathError } from '../errors.ts';
import { BPS, big, checked, isqrt, mulDivCeil, mulDivFloor, type AmountLike } from './bigint.ts';

/** Shares locked in the burn account by the first deposit of every pool. */
export const MINIMUM_LIQUIDITY = 1000n;

export interface SwapQuote {
  amountIn: string;
  amountOut: string;
  /** treasury part of the fee: floor(amount_in * fee_bps * protocol_share_bps / 1e8) */
  protocolFee: string;
  /** whole fee: amount_in - floor(amount_in * (1e4 - fee_bps) / 1e4) */
  feeAmount: string;
}

function checkFee(feeBps: number, protocolShareBps: number): void {
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps >= 10_000) {
    throw new MathError('ErrInvalidFeeTier', `fee ${feeBps} bps must be below 10000`);
  }
  if (!Number.isInteger(protocolShareBps) || protocolShareBps < 0 || protocolShareBps > 10_000) {
    throw new MathError('ErrInvalidParams', `protocol share ${protocolShareBps} bps exceeds 10000`);
  }
}

function positive(x: bigint, name: string, code = 'ErrInvalidAmount'): void {
  if (x <= 0n) throw new MathError(code, `${name} must be positive`);
}

/** Whole swap fee on amountIn. */
export function swapFee(amountIn: AmountLike, feeBps: number): string {
  const a = big(amountIn);
  return (a - mulDivFloor(a, BigInt(10_000 - feeBps), BPS)).toString();
}

/** Treasury part of the fee. */
export function protocolFee(
  amountIn: AmountLike,
  feeBps: number,
  protocolShareBps: number,
): string {
  return mulDivFloor(
    big(amountIn),
    BigInt(feeBps) * BigInt(protocolShareBps),
    BPS * BPS,
  ).toString();
}

/**
 * Exact-in swap against reserves (rIn, rOut):
 * in_after_fee = floor(in * (1e4 - fee) / 1e4); out = floor(rOut * in_after_fee / (rIn + in_after_fee)).
 */
export function quoteExactIn(
  reserveIn: AmountLike,
  reserveOut: AmountLike,
  amountIn: AmountLike,
  feeBps: number,
  protocolShareBps: number,
): SwapQuote {
  checkFee(feeBps, protocolShareBps);
  const rIn = big(reserveIn, 'reserve in');
  const rOut = big(reserveOut, 'reserve out');
  const a = big(amountIn, 'amount in');
  positive(rIn, 'reserve in', 'ErrInsufficientLiquidity');
  positive(rOut, 'reserve out', 'ErrInsufficientLiquidity');
  positive(a, 'amount in');
  const inAfterFee = mulDivFloor(a, BigInt(10_000 - feeBps), BPS);
  const out = mulDivFloor(rOut, inAfterFee, rIn + inAfterFee);
  if (out === 0n) throw new MathError('ErrZeroOutput', `${a} in gives nothing out`);
  checked(out);
  return {
    amountIn: a.toString(),
    amountOut: out.toString(),
    protocolFee: protocolFee(a, feeBps, protocolShareBps),
    feeAmount: (a - inAfterFee).toString(),
  };
}

/**
 * Exact-out swap: the least amount in that buys `amountOut` (0 < out < rOut):
 * in_after_fee = ceil(rIn * out / (rOut - out)); in = ceil(in_after_fee * 1e4 / (1e4 - fee)).
 */
export function quoteExactOut(
  reserveIn: AmountLike,
  reserveOut: AmountLike,
  amountOut: AmountLike,
  feeBps: number,
  protocolShareBps: number,
): SwapQuote {
  checkFee(feeBps, protocolShareBps);
  const rIn = big(reserveIn, 'reserve in');
  const rOut = big(reserveOut, 'reserve out');
  const out = big(amountOut, 'amount out');
  positive(rIn, 'reserve in', 'ErrInsufficientLiquidity');
  positive(out, 'amount out');
  if (out >= rOut)
    throw new MathError('ErrInsufficientLiquidity', `amount out ${out} ≥ reserve ${rOut}`);
  const inAfterFee = mulDivCeil(rIn, out, rOut - out);
  const a = checked(mulDivCeil(inAfterFee, BPS, BigInt(10_000 - feeBps)));
  return {
    amountIn: a.toString(),
    amountOut: out.toString(),
    protocolFee: protocolFee(a, feeBps, protocolShareBps),
    feeAmount: swapFee(a, feeBps),
  };
}

/** A pool side for multi-hop math: reserves in hop direction and the fee tier. */
export interface HopPool {
  reserveIn: AmountLike;
  reserveOut: AmountLike;
  feeBps: number;
}

export interface RouteQuote {
  amountIn: string;
  amountOut: string;
  hops: SwapQuote[];
}

/** Multi-hop exact-in: each hop sells what the previous one bought (x/amm PlanExactIn). */
export function quoteRouteExactIn(
  hops: HopPool[],
  amountIn: AmountLike,
  protocolShareBps: number,
): RouteQuote {
  if (hops.length === 0) throw new MathError('ErrInvalidRoute', 'empty route');
  const out: SwapQuote[] = [];
  let amount: AmountLike = amountIn;
  for (const h of hops) {
    const q = quoteExactIn(h.reserveIn, h.reserveOut, amount, h.feeBps, protocolShareBps);
    out.push(q);
    amount = q.amountOut;
  }
  return { amountIn: big(amountIn).toString(), amountOut: String(amount), hops: out };
}

/** Multi-hop exact-out: computed from the last hop backwards (x/amm PlanExactOut). */
export function quoteRouteExactOut(
  hops: HopPool[],
  amountOut: AmountLike,
  protocolShareBps: number,
): RouteQuote {
  if (hops.length === 0) throw new MathError('ErrInvalidRoute', 'empty route');
  const quotes: SwapQuote[] = new Array<SwapQuote>(hops.length);
  let need: AmountLike = amountOut;
  for (let i = hops.length - 1; i >= 0; i--) {
    const h = hops[i] as HopPool;
    const q = quoteExactOut(h.reserveIn, h.reserveOut, need, h.feeBps, protocolShareBps);
    quotes[i] = q;
    need = q.amountIn;
  }
  return { amountIn: String(need), amountOut: big(amountOut).toString(), hops: quotes };
}

/**
 * Price impact in bps of a hop (rounded up): how much less than the spot price the trade gets,
 * fee excluded. impact = 1 - out / (in_after_fee * rOut / rIn).
 */
export function priceImpact(
  reserveIn: AmountLike,
  reserveOut: AmountLike,
  amountIn: AmountLike,
  amountOut: AmountLike,
  feeBps: number,
): number {
  return impactBps([{ reserveIn, reserveOut, feeBps, amountIn, amountOut }]);
}

/** Combined price impact of a route: 1 - Π(1 - impact_hop), in bps rounded up. */
export function impactBps(
  hops: Array<HopPool & { amountIn: AmountLike; amountOut: AmountLike }>,
): number {
  let num = 1n;
  let den = 1n;
  for (const h of hops) {
    const inAfterFee = mulDivFloor(big(h.amountIn), BigInt(10_000 - h.feeBps), BPS);
    num *= big(h.amountOut) * big(h.reserveIn);
    den *= inAfterFee * big(h.reserveOut);
  }
  if (den === 0n || num >= den) return 0;
  return Number(mulDivCeil(den - num, BPS, den));
}

/** Spot price of a pool in units of `reserveIn` per unit of `reserveOut` as a fraction. */
export function spotPrice(
  reserveIn: AmountLike,
  reserveOut: AmountLike,
): { num: bigint; den: bigint } {
  return { num: big(reserveIn), den: big(reserveOut) };
}

export interface InitialLiquidity {
  /** shares minted to the depositor: isqrt(a*b) - MINIMUM_LIQUIDITY */
  shares: string;
  /** total_shares of the new pool: isqrt(a*b) */
  totalShares: string;
}

/** First deposit (a, b) of a pool. */
export function initialShares(amountA: AmountLike, amountB: AmountLike): InitialLiquidity {
  const a = big(amountA, 'amount a');
  const b = big(amountB, 'amount b');
  positive(a, 'amount a');
  positive(b, 'amount b');
  const root = isqrt(a * b);
  const shares = root - MINIMUM_LIQUIDITY;
  if (shares <= 0n) {
    throw new MathError(
      'ErrInsufficientLiquidity',
      `isqrt(${a} * ${b}) must exceed ${MINIMUM_LIQUIDITY}`,
    );
  }
  checked(shares);
  return { shares: shares.toString(), totalShares: root.toString() };
}

export interface AddLiquidityQuote {
  shares: string;
  amount0: string;
  amount1: string;
}

/**
 * Deposit of at most (max0, max1): shares = min(floor(max0*S/r0), floor(max1*S/r1)),
 * amount_i = ceil(shares * r_i / S); the rest stays with the depositor.
 */
export function addLiquidityShares(
  reserve0: AmountLike,
  reserve1: AmountLike,
  totalShares: AmountLike,
  max0: AmountLike,
  max1: AmountLike,
): AddLiquidityQuote {
  const r0 = big(reserve0);
  const r1 = big(reserve1);
  const s = big(totalShares);
  positive(r0, 'reserve0', 'ErrInsufficientLiquidity');
  positive(r1, 'reserve1', 'ErrInsufficientLiquidity');
  positive(s, 'total shares', 'ErrInsufficientLiquidity');
  const m0 = big(max0);
  const m1 = big(max1);
  positive(m0, 'max_a');
  positive(m1, 'max_b');
  const s0 = mulDivFloor(m0, s, r0);
  const s1 = mulDivFloor(m1, s, r1);
  const sh = s1 < s0 ? s1 : s0;
  if (sh === 0n) throw new MathError('ErrZeroOutput', 'deposit too small for one share');
  return {
    shares: checked(sh).toString(),
    amount0: checked(mulDivCeil(sh, r0, s)).toString(),
    amount1: checked(mulDivCeil(sh, r1, s)).toString(),
  };
}

/** Withdrawal: amount_i = floor(shares * r_i / S); both must be > 0 and shares < S. */
export function removeLiquidity(
  reserve0: AmountLike,
  reserve1: AmountLike,
  totalShares: AmountLike,
  shares: AmountLike,
): { amount0: string; amount1: string } {
  const sh = big(shares);
  const s = big(totalShares);
  positive(sh, 'shares');
  positive(s, 'total shares', 'ErrInsufficientLiquidity');
  if (sh >= s) throw new MathError('ErrInsufficientLiquidity', `shares ${sh} ≥ total shares ${s}`);
  const a0 = mulDivFloor(sh, big(reserve0), s);
  const a1 = mulDivFloor(sh, big(reserve1), s);
  if (a0 === 0n || a1 === 0n)
    throw new MathError('ErrZeroOutput', `${sh} shares redeem ${a0} and ${a1}`);
  return { amount0: a0.toString(), amount1: a1.toString() };
}

/** r0' * r1' ≥ r0 * r1. */
export function kNotDecreased(
  r0: AmountLike,
  r1: AmountLike,
  newR0: AmountLike,
  newR1: AmountLike,
): boolean {
  return big(newR0) * big(newR1) >= big(r0) * big(r1);
}
