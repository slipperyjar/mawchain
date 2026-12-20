/**
 * Bonding-curve quotes for the Pump trade panel and the deploy form. All math is
 * `math.curve` of @degen/sdk (bit for bit with x/launchpad, vectors in launchpad.json); this file
 * only maps it to the panel's TradeQuote and adds slippage. Money stays in base-unit strings.
 */
import { math, minWithSlippage, type CurveParams } from '@degen/sdk';
import type { CurveState } from '@degen/types';
import type { TradeQuote, TradeSide } from '@degen/ui';

/** Live curve numbers the quote needs: indexer CurveState plus the curve's fixed initial_real_token. */
export interface LiveCurve {
  vQuote: string;
  vToken: string;
  rQuote: string;
  rToken: string;
  complete: boolean;
  /** fixed at creation (01 §8); sells above what the curve sold are refused */
  initialRealToken: string;
}

export interface CurveQuote extends TradeQuote {
  /** the buy takes the last token: graduation follows in the same tx */
  completes: boolean;
  /** quote returned to the buyer on the last buy (base units) */
  refund: string;
  /** curve state after the trade */
  after: { vQuote: string; vToken: string; rQuote: string; rToken: string };
  /** progress after the trade, bps */
  progressAfterBps: number;
}

export function liveCurveOf(state: CurveState, initialRealToken: string): LiveCurve {
  return {
    vQuote: state.vQuote,
    vToken: state.vToken,
    rQuote: state.rQuote,
    rToken: state.rToken,
    complete: state.complete,
    initialRealToken,
  };
}

/**
 * Quote of a curve trade: buy spends `amountIn` udegen (fee included), sell sells `amountIn`
 * token base units. `minOut` is what the chain enforces (`min_tokens_out` / `min_quote_out`).
 * Throws MathError with the chain error name (ErrZeroOutput, ErrInsufficientLiquidity, …).
 */
export function quoteCurveTrade(
  curve: LiveCurve,
  side: TradeSide,
  amountIn: string,
  params: Pick<CurveParams, 'tradeFeeBps' | 'protocolShareBps' | 'creatorShareBps'>,
  slippageBps: number,
): CurveQuote {
  const state = { ...curve, complete: curve.complete };
  if (side === 'buy') {
    const q = math.curve.quoteBuy(state, amountIn, params);
    return {
      amountIn,
      expectedOut: q.tokensOut,
      minOut: minWithSlippage(q.tokensOut, slippageBps),
      priceImpactBps: math.curve.buyImpactBps(state, q),
      fees: q.fee.total,
      venue: 'curve',
      completes: q.completes,
      refund: q.refund,
      after: q.state,
      progressAfterBps: math.curve.progressBps(curve.initialRealToken, q.state.rToken, q.completes),
    };
  }
  const q = math.curve.quoteSell(state, amountIn, {
    ...params,
    initialRealToken: curve.initialRealToken,
  });
  return {
    amountIn,
    expectedOut: q.quoteOut,
    minOut: minWithSlippage(q.quoteOut, slippageBps),
    priceImpactBps: math.curve.sellImpactBps(state, amountIn, q),
    fees: q.fee.total,
    venue: 'curve',
    completes: false,
    refund: '0',
    after: q.state,
    progressAfterBps: math.curve.progressBps(curve.initialRealToken, q.state.rToken),
  };
}

/**
 * The pre-sign check: re-quotes on the state just read from the chain and refuses when the
 * expected output dropped below the user's `minOut` (the tx would fail with ErrSlippage).
 */
export function recheckOnChain(
  fresh: LiveCurve,
  side: TradeSide,
  amountIn: string,
  minOut: string,
  params: Pick<CurveParams, 'tradeFeeBps' | 'protocolShareBps' | 'creatorShareBps'>,
):
  | { ok: true; quote: CurveQuote }
  | { ok: false; reason: 'complete' | 'slippage'; quote?: CurveQuote } {
  if (fresh.complete) return { ok: false, reason: 'complete' };
  const quote = quoteCurveTrade(fresh, side, amountIn, params, 0);
  if (BigInt(quote.expectedOut) < BigInt(minOut)) return { ok: false, reason: 'slippage', quote };
  return { ok: true, quote };
}

export interface DevBuyPreview {
  /** tokens the creator receives */
  tokensOut: string;
  /** udegen that enters the curve */
  quoteNet: string;
  /** udegen spent including the fee */
  quoteSpent: string;
  fee: string;
  /** cap in tokens: initial_real_token * max_dev_buy_bps / 1e4 */
  maxTokens: string;
  /** largest dev buy within the cap, udegen with the fee */
  maxQuote: string;
  tooLarge: boolean;
  /** curve right after creation + dev buy */
  after: { vQuote: string; vToken: string; rQuote: string; rToken: string };
  progressBps: number;
}

/** Dev buy on a fresh curve (01 §8 step 6), capped by `max_dev_buy_bps` (ErrDevBuyTooLarge). */
export function previewDevBuy(devBuyQuote: string, params: CurveParams): DevBuyPreview | null {
  const fresh = math.curve.newCurveState(params);
  const maxTokens = math.curve.maxDevBuyTokens(params);
  const maxQuote = maxDevBuyQuote(params);
  if (BigInt(devBuyQuote || '0') <= 0n) return null;
  const q = math.curve.quoteBuy(fresh, devBuyQuote, params);
  return {
    tokensOut: q.tokensOut,
    quoteNet: q.quoteNet,
    quoteSpent: q.quoteSpent,
    fee: q.fee.total,
    maxTokens,
    maxQuote,
    tooLarge: BigInt(q.tokensOut) > BigInt(maxTokens),
    after: q.state,
    progressBps: math.curve.progressBps(params.initialRealToken, q.state.rToken, q.completes),
  };
}

/**
 * The largest dev buy (udegen, fee included) whose tokens stay within the cap. Exact-out gives the
 * least input reaching the cap; one unit less buys fewer tokens, so the answer is that input or
 * the one below it.
 */
export function maxDevBuyQuote(params: CurveParams): string {
  const fresh = math.curve.newCurveState(params);
  const cap = BigInt(math.curve.maxDevBuyTokens(params));
  const q = math.curve.quoteBuyExactOut(fresh, cap, params);
  const input = BigInt(q.quoteSpent) + BigInt(q.refund);
  return (BigInt(q.tokensOut) > cap ? input - 1n : input).toString();
}

/** `{x} DEGEN in curve · {y}% to graduation` numbers: whole DEGEN in r_quote and the target. */
export function graduationTarget(params: CurveParams): string {
  return math.curve.finalQuote(params);
}
