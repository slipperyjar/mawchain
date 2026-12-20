/**
 * Bonding-curve math of x/launchpad (01 §8), bit for bit with chain/x/launchpad/types/curve.go
 * and checked against packages/config/vectors/launchpad.json, including the last-buy cut and the
 * graduation preview. Price = v_quote / v_token, k = v_quote * v_token.
 */
import { DENOM } from '@degen/config';
import { ratioToDec } from '../amount/decimal.ts';
import { MathError } from '../errors.ts';
import { initialShares } from './amm.ts';
import { BPS, big, checked, mulDivCeil, mulDivFloor, type AmountLike } from './bigint.ts';

export interface CurveState {
  vQuote: AmountLike;
  vToken: AmountLike;
  rQuote: AmountLike;
  rToken: AmountLike;
  /** graduated curves refuse trades (ErrCurveComplete) */
  complete?: boolean;
}

/** Curve state with string amounts, as returned by the math. */
export interface CurveStateOut {
  vQuote: string;
  vToken: string;
  rQuote: string;
  rToken: string;
}

export interface CurveFeeParams {
  tradeFeeBps: number;
  protocolShareBps: number;
  creatorShareBps: number;
}

/** Launchpad params the curve math and graduation preview need (x/launchpad Params). */
export interface CurveParams extends CurveFeeParams {
  totalSupply: AmountLike;
  initialVirtualToken: AmountLike;
  initialRealToken: AmountLike;
  initialVirtualQuote: AmountLike;
  graduationFee: AmountLike;
  maxDevBuyBps?: number;
}

/** Default launchpad parameters of 01 §8 (TUNE): read live values with DegenClient. */
export const DEFAULT_CURVE_PARAMS: Readonly<CurveParams> = {
  totalSupply: '1000000000000000',
  initialVirtualToken: '1073000000000000',
  initialRealToken: '793100000000000',
  initialVirtualQuote: '3000000000',
  tradeFeeBps: 100,
  protocolShareBps: 7000,
  creatorShareBps: 3000,
  graduationFee: '300000000',
  maxDevBuyBps: 1000,
};

export interface FeeSplit {
  total: string;
  /** fee - creator: the treasury part (protocol share plus the remainder) */
  protocol: string;
  /** floor(fee * creator_share_bps / 1e4), accrues to the creator */
  creator: string;
}

export interface BuyQuote {
  tokensOut: string;
  /** quote that enters the curve (r_quote) */
  quoteNet: string;
  /** what the buyer pays: quoteNet + fee = quote_in - refund */
  quoteSpent: string;
  fee: FeeSplit;
  refund: string;
  /** the buy takes the last token: graduation follows in the same tx */
  completes: boolean;
  state: CurveStateOut;
}

export interface SellQuote {
  /** quote that leaves the curve */
  quoteGross: string;
  /** what the seller receives: gross - fee */
  quoteOut: string;
  fee: FeeSplit;
  state: CurveStateOut;
}

export interface GraduationPreview {
  graduationFee: string;
  /** udegen that seeds the pool: r_quote - graduation_fee */
  poolQuote: string;
  /** reserved tokens that seed the pool */
  poolToken: string;
  /** total shares of the new pool, all locked in the burn account */
  lpBurned: string;
}

function checkFees(p: CurveFeeParams): void {
  const ok = (x: number) => Number.isInteger(x) && x >= 0;
  if (
    !ok(p.tradeFeeBps) ||
    !ok(p.protocolShareBps) ||
    !ok(p.creatorShareBps) ||
    p.tradeFeeBps >= 10_000 ||
    p.protocolShareBps + p.creatorShareBps > 10_000
  ) {
    throw new MathError(
      'ErrInvalidParams',
      `fee ${p.tradeFeeBps} bps, shares ${p.protocolShareBps} + ${p.creatorShareBps} bps`,
    );
  }
}

interface BigState {
  vq: bigint;
  vt: bigint;
  rq: bigint;
  rt: bigint;
}

function parseState(s: CurveState): BigState {
  const st = {
    vq: big(s.vQuote, 'v_quote'),
    vt: big(s.vToken, 'v_token'),
    rq: big(s.rQuote, 'r_quote'),
    rt: big(s.rToken, 'r_token'),
  };
  if (st.vq < 0n || st.vt < 0n || st.rq < 0n || st.rt < 0n) {
    throw new MathError('ErrInvalidAmount', 'curve amounts must be non-negative');
  }
  if (st.vq <= 0n || st.vt <= st.rt || st.rq > st.vq) {
    throw new MathError(
      'ErrInvalidAmount',
      'curve needs v_quote > 0, v_token > r_token and r_quote ≤ v_quote',
    );
  }
  return st;
}

function out(s: BigState): CurveStateOut {
  return {
    vQuote: s.vq.toString(),
    vToken: s.vt.toString(),
    rQuote: s.rq.toString(),
    rToken: s.rt.toString(),
  };
}

/** Splits a trade fee: creator = floor(fee * creator_share / 1e4), protocol = the rest. */
export function splitFee(fee: AmountLike, p: CurveFeeParams): FeeSplit {
  const f = big(fee);
  const creator = mulDivFloor(f, BigInt(p.creatorShareBps), BPS);
  return { total: f.toString(), protocol: (f - creator).toString(), creator: creator.toString() };
}

/**
 * Buy with at most quoteIn (fee included):
 *   fee = ceil(in * bps / 1e4); q = in - fee; new_vt = ceil(k / (vq + q)); out = vt - new_vt.
 * If out ≥ r_token the buyer takes exactly the rest (last-buy cut):
 *   out = r_token; q = ceil(k / (vt - rt)) - vq; fee = ceil(q * bps / (1e4 - bps)); refund = in - q - fee.
 */
export function quoteBuy(state: CurveState, quoteIn: AmountLike, p: CurveFeeParams): BuyQuote {
  checkFees(p);
  if (state.complete) throw new MathError('ErrCurveComplete', 'the curve has graduated');
  const s = parseState(state);
  if (s.rt <= 0n) throw new MathError('ErrCurveComplete', 'no tokens left on the curve');
  const input = big(quoteIn, 'quote_in');
  if (input <= 0n) throw new MathError('ErrInvalidAmount', 'quote_in must be positive');
  const feeBps = BigInt(p.tradeFeeBps);

  let fee = mulDivCeil(input, feeBps, BPS);
  let q = input - fee;
  if (q <= 0n) throw new MathError('ErrZeroOutput', `quote_in ${input} does not cover the fee`);
  const k = s.vq * s.vt;
  const newVt = mulDivCeil(k, 1n, s.vq + q);
  let tokens = s.vt - newVt;
  let refund = 0n;
  let completes = false;
  if (tokens >= s.rt) {
    completes = true;
    tokens = s.rt;
    q = mulDivCeil(k, 1n, s.vt - s.rt) - s.vq;
    fee = mulDivCeil(q, feeBps, BPS - feeBps);
    refund = input - q - fee;
  }
  if (tokens <= 0n) throw new MathError('ErrZeroOutput', `quote_in ${input} buys no tokens`);
  if (refund < 0n) throw new MathError('ErrInvalidAmount', 'negative refund');
  checked(tokens);
  checked(q);
  checked(fee);
  return {
    tokensOut: tokens.toString(),
    quoteNet: q.toString(),
    quoteSpent: (q + fee).toString(),
    fee: splitFee(fee, p),
    refund: refund.toString(),
    completes,
    state: out({ vq: s.vq + q, vt: s.vt - tokens, rq: s.rq + q, rt: s.rt - tokens }),
  };
}

/**
 * Sell tokensIn: new_vq = ceil(k / (vt + in)); gross = vq - new_vq (≤ r_quote);
 * fee = ceil(gross * bps / 1e4); net = gross - fee. With `initialRealToken`, a sell above what the
 * curve has sold (initial_real_token - r_token) is refused first, like the keeper does.
 */
export function quoteSell(
  state: CurveState,
  tokensIn: AmountLike,
  p: CurveFeeParams & { initialRealToken?: AmountLike },
): SellQuote {
  checkFees(p);
  if (state.complete) throw new MathError('ErrCurveComplete', 'the curve has graduated');
  const s = parseState(state);
  const input = big(tokensIn, 'tokens_in');
  if (input <= 0n) throw new MathError('ErrInvalidAmount', 'tokens_in must be positive');
  if (p.initialRealToken !== undefined) {
    const sold = big(p.initialRealToken) - s.rt;
    if (input > sold) {
      throw new MathError(
        'ErrInsufficientLiquidity',
        `the curve sold ${sold}, cannot buy back ${input}`,
      );
    }
  }
  const k = s.vq * s.vt;
  const newVq = mulDivCeil(k, 1n, s.vt + input);
  const gross = s.vq - newVq;
  if (gross > s.rq) {
    throw new MathError(
      'ErrInsufficientLiquidity',
      `sell would take ${gross}, the curve holds ${s.rq}`,
    );
  }
  const fee = mulDivCeil(gross, BigInt(p.tradeFeeBps), BPS);
  const net = gross - fee;
  if (net <= 0n)
    throw new MathError('ErrZeroOutput', `tokens_in ${input} returns nothing after the fee`);
  return {
    quoteGross: gross.toString(),
    quoteOut: net.toString(),
    fee: splitFee(fee, p),
    state: out({
      vq: s.vq - gross,
      vt: checked(s.vt + input),
      rq: s.rq - gross,
      rt: checked(s.rt + input),
    }),
  };
}

/**
 * The least quote_in whose buy yields at least `tokensOut` (exact-out on the curve). Buying the
 * whole rest (tokensOut ≥ r_token) returns the quote that completes the curve.
 */
export function quoteBuyExactOut(
  state: CurveState,
  tokensOut: AmountLike,
  p: CurveFeeParams,
): BuyQuote {
  checkFees(p);
  if (state.complete) throw new MathError('ErrCurveComplete', 'the curve has graduated');
  const s = parseState(state);
  let want = big(tokensOut, 'tokens_out');
  if (want <= 0n) throw new MathError('ErrInvalidAmount', 'tokens_out must be positive');
  if (want > s.rt) want = s.rt;
  const feeBps = BigInt(p.tradeFeeBps);
  // q such that vt - ceil(k / (vq + q)) ≥ want  ⇔  q ≥ ceil(k / (vt - want)) - vq.
  const k = s.vq * s.vt;
  const q = mulDivCeil(k, 1n, s.vt - want) - s.vq;
  // quote_in - ceil(quote_in * bps / 1e4) ≥ q; start from the algebraic bound and step up.
  let input = mulDivCeil(q, BPS, BPS - feeBps);
  for (let i = 0; i < 4; i++) {
    const fee = mulDivCeil(input, feeBps, BPS);
    if (input - fee >= q) break;
    input += 1n;
  }
  while (input > 1n) {
    const prev = input - 1n;
    if (prev - mulDivCeil(prev, feeBps, BPS) < q) break;
    input = prev;
  }
  return quoteBuy(state, input, p);
}

/** The least tokens_in whose sell pays at least `quoteOut` (exact-out on the curve, binary search). */
export function quoteSellExactOut(
  state: CurveState,
  quoteOut: AmountLike,
  p: CurveFeeParams & { initialRealToken?: AmountLike },
): SellQuote & { tokensIn: string } {
  const want = big(quoteOut, 'quote_out');
  if (want <= 0n) throw new MathError('ErrInvalidAmount', 'quote_out must be positive');
  const s = parseState(state);
  let hi = p.initialRealToken !== undefined ? big(p.initialRealToken) - s.rt : s.vt;
  if (hi <= 0n) throw new MathError('ErrInsufficientLiquidity', 'the curve has not sold anything');
  const max = tryQuoteSell(state, hi, p);
  if (!max || big(max.quoteOut) < want) {
    throw new MathError('ErrInsufficientLiquidity', `the curve cannot pay ${want}`);
  }
  let lo = 1n;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    const q = tryQuoteSell(state, mid, p);
    if (q && big(q.quoteOut) >= want) hi = mid;
    else lo = mid + 1n;
  }
  return { ...quoteSell(state, lo, p), tokensIn: lo.toString() };
}

function tryQuoteSell(
  state: CurveState,
  tokens: bigint,
  p: CurveFeeParams & { initialRealToken?: AmountLike },
): SellQuote | null {
  try {
    return quoteSell(state, tokens, p);
  } catch (e) {
    if (e instanceof MathError && e.code === 'ErrZeroOutput') return null;
    throw e;
  }
}

/** (initial_real_token - r_token) * 1e4 / initial_real_token, rounded down; 10000 when complete. */
export function progressBps(
  initialRealToken: AmountLike,
  rToken: AmountLike,
  complete = false,
): number {
  if (complete) return 10_000;
  const ir = big(initialRealToken);
  const rt = big(rToken);
  if (ir <= 0n || rt >= ir) return 0;
  if (rt <= 0n) return 10_000;
  return Number(mulDivFloor(ir - rt, BPS, ir));
}

/** The least r_quote a fresh curve holds when it completes: ceil(k / (vt - rt)) - vq. */
export function finalQuote(p: CurveParams): string {
  const vq = big(p.initialVirtualQuote);
  const vt = big(p.initialVirtualToken);
  return (mulDivCeil(vq * vt, 1n, vt - big(p.initialRealToken)) - vq).toString();
}

/** Tokens kept off the curve for the graduation pool: total_supply - initial_real_token. */
export function reservedToken(p: CurveParams): string {
  return (big(p.totalSupply) - big(p.initialRealToken)).toString();
}

/** Dev buy cap in tokens: floor(initial_real_token * max_dev_buy_bps / 1e4). */
export function maxDevBuyTokens(p: CurveParams): string {
  return mulDivFloor(big(p.initialRealToken), BigInt(p.maxDevBuyBps ?? 1000), BPS).toString();
}

/** What graduation moves into x/amm when a curve with `rQuote` completes. */
export function graduationPreview(rQuote: AmountLike, p: CurveParams): GraduationPreview {
  const poolQuote = big(rQuote) - big(p.graduationFee);
  if (poolQuote <= 0n)
    throw new MathError('ErrInvalidParams', 'r_quote does not cover the graduation fee');
  const token = reservedToken(p);
  return {
    graduationFee: big(p.graduationFee).toString(),
    poolQuote: poolQuote.toString(),
    poolToken: token,
    lpBurned: initialShares(poolQuote, token).totalShares,
  };
}

/** Fresh curve state from params. */
export function newCurveState(p: CurveParams): CurveStateOut {
  return {
    vQuote: big(p.initialVirtualQuote).toString(),
    vToken: big(p.initialVirtualToken).toString(),
    rQuote: '0',
    rToken: big(p.initialRealToken).toString(),
  };
}

/**
 * Spot price in DEGEN per 1 whole token (02 §1.2): v_quote / v_token scaled by the decimals of
 * the token (launchpad tokens: 6) and of the native coin.
 */
export function priceAt(state: CurveState, tokenDecimals = 6): string {
  const vq = big(state.vQuote);
  const vt = big(state.vToken);
  return ratioToDec(vq * 10n ** BigInt(tokenDecimals), vt * 10n ** BigInt(DENOM.exponent));
}

/**
 * Market cap in DEGEN (Dec): spot price × total supply. `totalSupply` is in base units, so the
 * token's decimals cancel out: (vq / vt) × 10^td / 10^6 × supply / 10^td.
 */
export function mcapAt(state: CurveState, totalSupply: AmountLike): string {
  const vq = big(state.vQuote);
  const vt = big(state.vToken);
  return ratioToDec(vq * big(totalSupply), vt * 10n ** BigInt(DENOM.exponent));
}

/** Price impact of a curve buy in bps (spot v_quote/v_token vs. what the net quote bought). */
export function buyImpactBps(state: CurveState, quote: BuyQuote): number {
  const vq = big(state.vQuote);
  const vt = big(state.vToken);
  const ideal = big(quote.quoteNet) * vt;
  const got = big(quote.tokensOut) * vq;
  if (ideal === 0n || got >= ideal) return 0;
  return Number(mulDivCeil(ideal - got, BPS, ideal));
}

/** Price impact of a curve sell in bps. */
export function sellImpactBps(state: CurveState, tokensIn: AmountLike, quote: SellQuote): number {
  const vq = big(state.vQuote);
  const vt = big(state.vToken);
  const ideal = big(tokensIn) * vq;
  const got = big(quote.quoteGross) * vt;
  if (ideal === 0n || got >= ideal) return 0;
  return Number(mulDivCeil(ideal - got, BPS, ideal));
}
