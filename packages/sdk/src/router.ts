/**
 * Router: one quote for any pair (P05 §1).
 *
 * - a token on its bonding curve trades through x/launchpad against DEGEN;
 * - everything else goes through x/amm: the best of the direct pools and the paths through a
 *   shared denom (usually udegen), up to 3 hops when no shorter path exists;
 * - the math is the same as the chain's (math.curve / math.amm, vector-checked), so `expectedOut`
 *   is exact for the state the source returned; `minOut` / `maxIn` add the slippage tolerance.
 */
import { DENOM } from '@degen/config';
import { checkBps, maxWithSlippage, minWithSlippage } from './amount/index.ts';
import { MathError, RouteError } from './errors.ts';
import { amm, curve } from './math/index.ts';
import type { AmountLike } from './math/bigint.ts';
import * as msgs from './msgs/index.ts';
import { taFromDenom } from './ta.ts';
import type { EncodeObject } from './types.ts';

export interface CurveSnapshot {
  ta: string;
  vQuote: string;
  vToken: string;
  rQuote: string;
  rToken: string;
  initialRealToken: string;
  complete: boolean;
}

export interface PoolSnapshot {
  id: number;
  denom0: string;
  denom1: string;
  reserve0: string;
  reserve1: string;
  feeBps: number;
}

export interface RouterParams {
  curve: curve.CurveParams;
  /** x/amm protocol_fee_share_bps */
  protocolShareBps: number;
  /** x/amm max_hops (the router uses at most 3) */
  maxHops: number;
}

/** Where the router reads state. `DegenClient.routerSource()` implements it over REST. */
export interface RouterSource {
  getCurve(ta: string): Promise<CurveSnapshot | null>;
  getPoolsByDenom(denom: string): Promise<PoolSnapshot[]>;
  getParams(): Promise<RouterParams>;
}

export type Side = 'exactIn' | 'exactOut';

export interface QuoteParams {
  denomIn: string;
  denomOut: string;
  /** exactIn: amount of denomIn; exactOut: amount of denomOut (base units) */
  amount: AmountLike;
  side: Side;
  /** slippage tolerance, 0..9999 bps */
  slippageBps: number;
  /** when set, `msgs` holds the ready messages for this sender */
  sender?: string;
}

export interface RouteHop {
  venue: 'curve' | 'amm';
  poolId: number | null;
  denomIn: string;
  denomOut: string;
  amountIn: string;
  amountOut: string;
  feeBps: number;
}

export interface QuoteFee {
  denom: string;
  amount: string;
  kind: 'lp' | 'protocol' | 'creator';
}

export interface Quote {
  venue: 'curve' | 'amm';
  side: Side;
  denomIn: string;
  denomOut: string;
  /** what the trade takes at the current state (exactOut: the computed input) */
  amountIn: string;
  /** what the trade gives at the current state (exactIn: the computed output) */
  expectedOut: string;
  /** the least the user accepts: the message's min out */
  minOut: string;
  /** the most the user pays: the message's max in (exactIn: = amountIn) */
  maxIn: string;
  priceImpactBps: number;
  fees: QuoteFee[];
  route: RouteHop[];
  /** a curve buy that takes the last tokens: graduation runs in the same tx */
  completesCurve: boolean;
  /** gas hint for TxManager (`graduation` needs ~400k gas) */
  gasHint?: string;
  msgs: EncodeObject[];
}

const MAX_ROUTER_HOPS = 3;

export class Router {
  constructor(private readonly source: RouterSource) {}

  async quote(p: QuoteParams): Promise<Quote> {
    checkBps(p.slippageBps);
    if (p.denomIn === p.denomOut) throw new RouteError('SAME_DENOM', 'Pick two different tokens');
    const amount = BigInt(p.amount);
    if (amount <= 0n) throw new RouteError('ZERO_AMOUNT', 'Enter an amount');

    const [curveIn, curveOut] = await Promise.all([
      this.activeCurve(p.denomIn),
      this.activeCurve(p.denomOut),
    ]);
    if (curveIn || curveOut) {
      const params = await this.source.getParams();
      if (curveOut && p.denomIn === DENOM.base) return this.curveBuy(p, amount, curveOut, params);
      if (curveIn && p.denomOut === DENOM.base) return this.curveSell(p, amount, curveIn, params);
      throw new RouteError(
        'ON_CURVE',
        'This token is still on its bonding curve: trade it against DEGEN',
      );
    }
    return this.ammQuote(p, amount);
  }

  private async activeCurve(denom: string): Promise<CurveSnapshot | null> {
    const ta = taFromDenom(denom);
    if (!ta) return null;
    const c = await this.source.getCurve(ta);
    return c && !c.complete ? c : null;
  }

  // ---------------------------------------------------------------- curve

  private curveFees(denom: string, split: curve.FeeSplit): QuoteFee[] {
    return [
      { denom, amount: split.protocol, kind: 'protocol' as const },
      { denom, amount: split.creator, kind: 'creator' as const },
    ].filter((f) => f.amount !== '0');
  }

  private curveBuy(p: QuoteParams, amount: bigint, c: CurveSnapshot, params: RouterParams): Quote {
    const fee = params.curve;
    const q =
      p.side === 'exactIn'
        ? curve.quoteBuy(c, amount, fee)
        : curve.quoteBuyExactOut(c, amount, fee);
    // exactIn pays `amount` (any last-buy refund comes back); exactOut pays exactly the computed cost.
    const quoteIn = p.side === 'exactIn' ? amount.toString() : q.quoteSpent;
    const minOut = minWithSlippage(p.side === 'exactIn' ? q.tokensOut : amount, p.slippageBps);
    const out: Quote = {
      venue: 'curve',
      side: p.side,
      denomIn: p.denomIn,
      denomOut: p.denomOut,
      amountIn: q.quoteSpent,
      expectedOut: q.tokensOut,
      minOut,
      maxIn: quoteIn,
      priceImpactBps: curve.buyImpactBps(c, q),
      fees: this.curveFees(DENOM.base, q.fee),
      route: [
        {
          venue: 'curve',
          poolId: null,
          denomIn: p.denomIn,
          denomOut: p.denomOut,
          amountIn: q.quoteSpent,
          amountOut: q.tokensOut,
          feeBps: fee.tradeFeeBps,
        },
      ],
      completesCurve: q.completes,
      ...(q.completes ? { gasHint: 'graduation' } : {}),
      msgs: [],
    };
    if (p.sender)
      out.msgs = [msgs.launchpad.buy({ buyer: p.sender, ta: c.ta, quoteIn, minTokensOut: minOut })];
    return out;
  }

  private curveSell(p: QuoteParams, amount: bigint, c: CurveSnapshot, params: RouterParams): Quote {
    const fee = { ...params.curve, initialRealToken: c.initialRealToken };
    let tokensIn: string;
    let q: curve.SellQuote;
    if (p.side === 'exactIn') {
      tokensIn = amount.toString();
      q = curve.quoteSell(c, amount, fee);
    } else {
      const r = curve.quoteSellExactOut(c, amount, fee);
      tokensIn = r.tokensIn;
      q = r;
    }
    const minOut = minWithSlippage(p.side === 'exactIn' ? q.quoteOut : amount, p.slippageBps);
    const out: Quote = {
      venue: 'curve',
      side: p.side,
      denomIn: p.denomIn,
      denomOut: p.denomOut,
      amountIn: tokensIn,
      expectedOut: q.quoteOut,
      minOut,
      maxIn: tokensIn,
      priceImpactBps: curve.sellImpactBps(c, tokensIn, q),
      fees: this.curveFees(DENOM.base, q.fee),
      route: [
        {
          venue: 'curve',
          poolId: null,
          denomIn: p.denomIn,
          denomOut: p.denomOut,
          amountIn: tokensIn,
          amountOut: q.quoteOut,
          feeBps: params.curve.tradeFeeBps,
        },
      ],
      completesCurve: false,
      msgs: [],
    };
    if (p.sender)
      out.msgs = [
        msgs.launchpad.sell({ seller: p.sender, ta: c.ta, tokensIn, minQuoteOut: minOut }),
      ];
    return out;
  }

  // ---------------------------------------------------------------- amm

  private async ammQuote(p: QuoteParams, amount: bigint): Promise<Quote> {
    const [params, poolsIn, poolsOut] = await Promise.all([
      this.source.getParams(),
      this.source.getPoolsByDenom(p.denomIn),
      this.source.getPoolsByDenom(p.denomOut),
    ]);
    const maxHops = Math.min(MAX_ROUTER_HOPS, params.maxHops || MAX_ROUTER_HOPS);
    let paths = shortPaths(p.denomIn, p.denomOut, poolsIn, poolsOut, maxHops);
    if (paths.length === 0 && maxHops >= 3)
      paths = await this.threeHopPaths(p.denomIn, p.denomOut, poolsIn, poolsOut);
    if (paths.length === 0) throw new RouteError('NO_ROUTE', 'No pool route between these tokens');

    let best: { path: Oriented[]; route: amm.RouteQuote } | null = null;
    let lastError: unknown = null;
    for (const path of paths) {
      const hops = path.map((h) => ({
        reserveIn: h.reserveIn,
        reserveOut: h.reserveOut,
        feeBps: h.pool.feeBps,
      }));
      try {
        const route =
          p.side === 'exactIn'
            ? amm.quoteRouteExactIn(hops, amount, params.protocolShareBps)
            : amm.quoteRouteExactOut(hops, amount, params.protocolShareBps);
        if (!best || better(p.side, route, path, best)) best = { path, route };
      } catch (e) {
        if (!(e instanceof MathError)) throw e;
        lastError = e;
      }
    }
    if (!best) {
      const code = lastError instanceof MathError ? lastError.code : 'NO_ROUTE';
      throw new RouteError(
        code === 'ErrZeroOutput' ? 'AMOUNT_TOO_SMALL' : 'INSUFFICIENT_LIQUIDITY',
        code === 'ErrZeroOutput' ? 'Amount too small' : 'Not enough liquidity for this trade',
      );
    }

    const { path, route } = best;
    // quoteRoute* returns one hop quote per pool of the path, in order.
    const hopQuote = (i: number) => route.hops[i] as amm.SwapQuote;
    const hopsWithAmounts = path.map((h, i) => ({
      reserveIn: h.reserveIn,
      reserveOut: h.reserveOut,
      feeBps: h.pool.feeBps,
      amountIn: hopQuote(i).amountIn,
      amountOut: hopQuote(i).amountOut,
    }));
    const fees: QuoteFee[] = [];
    path.forEach((h, i) => {
      const q = hopQuote(i);
      const denom = h.denomIn;
      const lp = BigInt(q.feeAmount) - BigInt(q.protocolFee);
      if (lp > 0n) fees.push({ denom, amount: lp.toString(), kind: 'lp' });
      if (q.protocolFee !== '0') fees.push({ denom, amount: q.protocolFee, kind: 'protocol' });
    });
    const minOut =
      p.side === 'exactIn' ? minWithSlippage(route.amountOut, p.slippageBps) : route.amountOut;
    const maxIn =
      p.side === 'exactOut' ? maxWithSlippage(route.amountIn, p.slippageBps) : route.amountIn;
    const out: Quote = {
      venue: 'amm',
      side: p.side,
      denomIn: p.denomIn,
      denomOut: p.denomOut,
      amountIn: route.amountIn,
      expectedOut: route.amountOut,
      minOut,
      maxIn,
      priceImpactBps: amm.impactBps(hopsWithAmounts),
      fees,
      route: path.map((h, i) => ({
        venue: 'amm' as const,
        poolId: h.pool.id,
        denomIn: h.denomIn,
        denomOut: h.denomOut,
        amountIn: hopQuote(i).amountIn,
        amountOut: hopQuote(i).amountOut,
        feeBps: h.pool.feeBps,
      })),
      completesCurve: false,
      msgs: [],
    };
    if (p.sender) {
      const routes = path.map((h) => ({ poolId: String(h.pool.id), denomOut: h.denomOut }));
      out.msgs = [
        p.side === 'exactIn'
          ? msgs.amm.swapExactIn({
              sender: p.sender,
              routes,
              tokenIn: { denom: p.denomIn, amount: route.amountIn },
              minAmountOut: minOut,
            })
          : msgs.amm.swapExactOut({
              sender: p.sender,
              routes,
              tokenOut: { denom: p.denomOut, amount: route.amountOut },
              maxAmountIn: maxIn,
            }),
      ];
    }
    return out;
  }

  /** in → X → Y → out where X is next to `in` and Y next to `out` (one extra lookup per side). */
  private async threeHopPaths(
    denomIn: string,
    denomOut: string,
    poolsIn: PoolSnapshot[],
    poolsOut: PoolSnapshot[],
  ): Promise<Oriented[][]> {
    const deepest = (pools: PoolSnapshot[], from: string) =>
      [...pools]
        .sort((a, b) => (reserveOf(b, from) > reserveOf(a, from) ? 1 : -1))
        .map((pl) => other(pl, from))
        .filter((d, i, arr) => d !== denomIn && d !== denomOut && arr.indexOf(d) === i)
        .slice(0, 4);
    const xs = deepest(poolsIn, denomIn);
    const extra = await Promise.all(xs.map((x) => this.source.getPoolsByDenom(x)));
    const paths: Oriented[][] = [];
    xs.forEach((x, i) => {
      for (const first of poolsIn.filter((pl) => other(pl, denomIn) === x)) {
        for (const mid of extra[i] ?? []) {
          const y = other(mid, x);
          if (y === denomIn || y === x || y === denomOut) continue;
          for (const last of poolsOut.filter((pl) => other(pl, denomOut) === y)) {
            paths.push([orient(first, denomIn), orient(mid, x), orient(last, y)]);
          }
        }
      }
    });
    return paths;
  }
}

interface Oriented {
  pool: PoolSnapshot;
  denomIn: string;
  denomOut: string;
  reserveIn: string;
  reserveOut: string;
}

const other = (pl: PoolSnapshot, d: string) => (pl.denom0 === d ? pl.denom1 : pl.denom0);
const reserveOf = (pl: PoolSnapshot, d: string) =>
  BigInt(pl.denom0 === d ? pl.reserve0 : pl.reserve1);
function orient(pl: PoolSnapshot, denomIn: string): Oriented {
  const zeroIn = pl.denom0 === denomIn;
  return {
    pool: pl,
    denomIn,
    denomOut: zeroIn ? pl.denom1 : pl.denom0,
    reserveIn: zeroIn ? pl.reserve0 : pl.reserve1,
    reserveOut: zeroIn ? pl.reserve1 : pl.reserve0,
  };
}

/** Direct pools and in → M → out through any shared denom M. */
function shortPaths(
  denomIn: string,
  denomOut: string,
  poolsIn: PoolSnapshot[],
  poolsOut: PoolSnapshot[],
  maxHops: number,
): Oriented[][] {
  const paths: Oriented[][] = [];
  for (const pl of poolsIn) if (other(pl, denomIn) === denomOut) paths.push([orient(pl, denomIn)]);
  if (maxHops < 2) return paths;
  for (const a of poolsIn) {
    const mid = other(a, denomIn);
    if (mid === denomOut) continue;
    for (const b of poolsOut) {
      if (other(b, denomOut) === mid) paths.push([orient(a, denomIn), orient(b, mid)]);
    }
  }
  return paths;
}

function better(
  side: Side,
  r: amm.RouteQuote,
  path: Oriented[],
  best: { path: Oriented[]; route: amm.RouteQuote },
): boolean {
  if (side === 'exactIn') {
    const a = BigInt(r.amountOut);
    const b = BigInt(best.route.amountOut);
    return a > b || (a === b && path.length < best.path.length);
  }
  const a = BigInt(r.amountIn);
  const b = BigInt(best.route.amountIn);
  return a < b || (a === b && path.length < best.path.length);
}

/** One-shot quote. */
export function quote(source: RouterSource, p: QuoteParams): Promise<Quote> {
  return new Router(source).quote(p);
}
