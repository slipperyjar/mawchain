/**
 * Pre-sign re-check (P10 §3, 00 §3 principle 1): right before signing, the reserves of every venue
 * of the quote are read again with direct chain queries (`client.getPool` / `client.getCurve`) and
 * the trade is recomputed with the SDK math (bit-exact with Go). If the fresh result breaks the
 * limits already written into the msgs (min out / max in), the quote is stale beyond the slippage
 * tolerance and the user must review a new one.
 */
import { MathError, math, taFromDenom } from '@degen/sdk';
import type { CurveSnapshot, HopPool, PoolSnapshot, Quote, RouterParams } from '@degen/sdk';
import { DENOM } from '@degen/config';

export interface RecheckSource {
  getPool(id: number): Promise<PoolSnapshot | null>;
  getCurve(ta: string): Promise<CurveSnapshot | null>;
  params(): Promise<RouterParams>;
}

export type RecheckResult =
  | { ok: true; expectedOut: string; amountIn: string }
  | { ok: false; reason: 'moved' | 'route' | 'graduated'; expectedOut: string | null };

type CheckedQuote = Pick<
  Quote,
  | 'venue'
  | 'side'
  | 'denomIn'
  | 'denomOut'
  | 'amountIn'
  | 'expectedOut'
  | 'minOut'
  | 'maxIn'
  | 'route'
>;

const moved = (expectedOut: string | null): RecheckResult => ({
  ok: false,
  reason: 'moved',
  expectedOut,
});

async function recheckCurve(src: RecheckSource, q: CheckedQuote): Promise<RecheckResult> {
  const buying = q.denomIn === DENOM.base;
  const ta = taFromDenom(buying ? q.denomOut : q.denomIn);
  if (!ta) return { ok: false, reason: 'route', expectedOut: null };
  const [curve, params] = await Promise.all([src.getCurve(ta), src.params()]);
  if (!curve || curve.complete) return { ok: false, reason: 'graduated', expectedOut: null };
  // The msg spends `maxIn` (quote_in for a buy, tokens_in for a sell) and requires `minOut`.
  try {
    if (buying) {
      const r = math.curve.quoteBuy(curve, q.maxIn, params.curve);
      return BigInt(r.tokensOut) >= BigInt(q.minOut)
        ? { ok: true, expectedOut: r.tokensOut, amountIn: r.quoteSpent }
        : moved(r.tokensOut);
    }
    const r = math.curve.quoteSell(curve, q.maxIn, {
      ...params.curve,
      initialRealToken: curve.initialRealToken,
    });
    return BigInt(r.quoteOut) >= BigInt(q.minOut)
      ? { ok: true, expectedOut: r.quoteOut, amountIn: q.maxIn }
      : moved(r.quoteOut);
  } catch (e) {
    if (e instanceof MathError) {
      if (e.code === 'ErrCurveComplete')
        return { ok: false, reason: 'graduated', expectedOut: null };
      return moved(null);
    }
    throw e;
  }
}

async function recheckAmm(src: RecheckSource, q: CheckedQuote): Promise<RecheckResult> {
  const [params, ...pools] = await Promise.all([
    src.params(),
    ...q.route.map((h) => (h.poolId === null ? Promise.resolve(null) : src.getPool(h.poolId))),
  ]);
  const hops: HopPool[] = [];
  for (let i = 0; i < q.route.length; i++) {
    const h = q.route[i];
    const p = pools[i];
    if (!h || !p) return { ok: false, reason: 'route', expectedOut: null };
    const zeroIn = p.denom0 === h.denomIn;
    if (!zeroIn && p.denom1 !== h.denomIn) return { ok: false, reason: 'route', expectedOut: null };
    hops.push({
      reserveIn: zeroIn ? p.reserve0 : p.reserve1,
      reserveOut: zeroIn ? p.reserve1 : p.reserve0,
      feeBps: p.feeBps,
    });
  }
  try {
    if (q.side === 'exactIn') {
      const r = math.amm.quoteRouteExactIn(hops, q.amountIn, params.protocolShareBps);
      return BigInt(r.amountOut) >= BigInt(q.minOut)
        ? { ok: true, expectedOut: r.amountOut, amountIn: r.amountIn }
        : moved(r.amountOut);
    }
    const r = math.amm.quoteRouteExactOut(hops, q.expectedOut, params.protocolShareBps);
    return BigInt(r.amountIn) <= BigInt(q.maxIn)
      ? { ok: true, expectedOut: r.amountOut, amountIn: r.amountIn }
      : moved(r.amountOut);
  } catch (e) {
    if (e instanceof MathError) return moved(null);
    throw e;
  }
}

/** Recomputes `quote` on fresh chain state; `ok: false` means "Price updated — review". */
export function recheckQuote(src: RecheckSource, quote: CheckedQuote): Promise<RecheckResult> {
  return quote.venue === 'curve' ? recheckCurve(src, quote) : recheckAmm(src, quote);
}
