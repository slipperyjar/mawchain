/**
 * Calculation rules shared by every UI (P06 §3). Pure functions over BigInt and decimal strings:
 * amounts never go through float. Ranking scores (trending) are floats on purpose — they are not
 * money and are never shown as amounts.
 */
import { DENOM } from '@degen/config';
import { fromScaled, ratioToDec, toScaled, DEC_PRECISION } from '@degen/sdk/amount';

export const QUOTE_DECIMALS = DENOM.exponent;
const P = BigInt(DEC_PRECISION);
const TEN = 10n;
const pow10 = (n: number): bigint => TEN ** BigInt(n);

/** udegen → DEGEN decimal string. */
export const quoteDec = (udegen: bigint | string): string =>
  fromScaled(typeof udegen === 'bigint' ? udegen : BigInt(udegen), QUOTE_DECIMALS);

/** DEGEN decimal string → udegen (truncated). */
export const decToQuote = (dec: string): bigint => toScaled(dec, QUOTE_DECIMALS);

/** Price of one whole token in DEGEN: (quote / 10^6) / (tokens / 10^decimals). */
export function priceOf(quoteBase: bigint, tokenBase: bigint, tokenDecimals: number): string {
  if (tokenBase <= 0n) return '0';
  return ratioToDec(quoteBase * pow10(tokenDecimals), tokenBase * pow10(QUOTE_DECIMALS));
}

/** value (DEGEN) of `tokenBase` units at `price` (DEGEN per whole token), 18 digits. */
export function valueOf(price: string, tokenBase: bigint, tokenDecimals: number): string {
  return fromScaled(
    (toScaled(price, DEC_PRECISION) * tokenBase) / pow10(tokenDecimals),
    DEC_PRECISION,
  );
}

/** Same as valueOf but in udegen, truncated (portfolio sums). */
export function valueQuoteBase(price: string, tokenBase: bigint, tokenDecimals: number): bigint {
  return (
    (toScaled(price, DEC_PRECISION) * tokenBase * pow10(QUOTE_DECIMALS)) /
    (pow10(tokenDecimals) * TEN ** P)
  );
}

export const addDec = (a: string, b: string): string =>
  fromScaled(toScaled(a, DEC_PRECISION) + toScaled(b, DEC_PRECISION), DEC_PRECISION);
export const subDec = (a: string, b: string): string =>
  fromScaled(toScaled(a, DEC_PRECISION) - toScaled(b, DEC_PRECISION), DEC_PRECISION);
export const cmpDec = (a: string, b: string): number => {
  const x = toScaled(a, DEC_PRECISION);
  const y = toScaled(b, DEC_PRECISION);
  return x === y ? 0 : x < y ? -1 : 1;
};
/** a × b of two decimal strings, truncated to 18 digits. */
export const mulDec = (a: string, b: string): string =>
  fromScaled((toScaled(a, DEC_PRECISION) * toScaled(b, DEC_PRECISION)) / TEN ** P, DEC_PRECISION);
export const maxDec = (a: string, b: string): string => (cmpDec(a, b) >= 0 ? a : b);
export const minDec = (a: string, b: string): string => (cmpDec(a, b) <= 0 ? a : b);

/** part / whole × 100 with `digits` fraction digits; "0" when whole is 0. */
export function pct(part: bigint, whole: bigint, digits = 4): string {
  if (whole <= 0n) return '0';
  return ratioToDec(part * 100n, whole, digits);
}

/** Signed percent change from `ref` to `last`; "0" when ref is 0. */
export function pctChange(ref: string, last: string, digits = 4): string {
  const r = toScaled(ref, DEC_PRECISION);
  if (r === 0n) return '0';
  const l = toScaled(last, DEC_PRECISION);
  return ratioToDec((l - r) * 100n, r, digits);
}

// ------------------------------------------------------------------ trades

export interface CurveTradeEvent {
  side: 'buy' | 'sell';
  tokenAmount: bigint;
  quoteGross: bigint;
  quoteNet: bigint;
}

/**
 * Curve trade (01 §8, events.proto): buy — quote_gross is what the trader paid, quote_net went into
 * the curve; sell — quote_gross left the curve, quote_net is what the trader received.
 * `quoteAmount` is the trader's side (paid / received); the price uses the curve side
 * (buy quote_net, sell quote_gross), so a buy and a sell at the same curve state show the same
 * price and candles do not jump by the 1 % fee (DECISIONS P06).
 */
export function curveTrade(ev: CurveTradeEvent, decimals: number) {
  const quoteAmount = ev.side === 'buy' ? ev.quoteGross : ev.quoteNet;
  const curveQuote = ev.side === 'buy' ? ev.quoteNet : ev.quoteGross;
  return {
    side: ev.side,
    tokenAmount: ev.tokenAmount,
    quoteAmount,
    price: priceOf(curveQuote, ev.tokenAmount, decimals),
  };
}

export interface SwapHop {
  denomIn: string;
  amountIn: bigint;
  denomOut: string;
  amountOut: bigint;
  feeAmount: bigint;
}

/**
 * AMM hop against the native denom → a token trade (P06 §3: in a multihop every hop where the
 * token trades against udegen is one trade). Price excludes the pool fee like the curve price:
 * buy (udegen in) (amount_in − fee) / amount_out, sell (token in) amount_out / (amount_in − fee).
 * Returns null for token/token hops.
 */
export function ammTrade(
  hop: SwapHop,
  quoteDenom: string,
  tokenDenomDecimals: (denom: string) => number | null,
) {
  if (hop.denomIn === quoteDenom && hop.denomOut !== quoteDenom) {
    const d = tokenDenomDecimals(hop.denomOut);
    if (d === null) return null;
    return {
      side: 'buy' as const,
      denom: hop.denomOut,
      tokenAmount: hop.amountOut,
      quoteAmount: hop.amountIn,
      price: priceOf(hop.amountIn - hop.feeAmount, hop.amountOut, d),
    };
  }
  if (hop.denomOut === quoteDenom && hop.denomIn !== quoteDenom) {
    const d = tokenDenomDecimals(hop.denomIn);
    if (d === null) return null;
    return {
      side: 'sell' as const,
      denom: hop.denomIn,
      tokenAmount: hop.amountIn,
      quoteAmount: hop.amountOut,
      price: priceOf(hop.amountOut, hop.amountIn - hop.feeAmount, d),
    };
  }
  return null;
}

// ------------------------------------------------------------------ positions and PnL

export interface PositionState {
  balance: bigint;
  /** udegen */
  cost: bigint;
  /** udegen, signed */
  realized: bigint;
  bought: bigint;
  sold: bigint;
  buys: number;
  sells: number;
  transferIn: boolean;
}

export const emptyPosition = (): PositionState => ({
  balance: 0n,
  cost: 0n,
  realized: 0n,
  bought: 0n,
  sold: 0n,
  buys: 0,
  sells: 0,
  transferIn: false,
});

/** Buy: cost basis grows by what the trader paid (fees included). */
export function applyBuy(p: PositionState, tokens: bigint, quotePaid: bigint): PositionState {
  return {
    ...p,
    balance: p.balance + tokens,
    cost: p.cost + quotePaid,
    bought: p.bought + quotePaid,
    buys: p.buys + 1,
  };
}

/**
 * Sell: realizes PnL proportionally — the removed cost is cost × sold / balance_before (floor),
 * realized += received − removed cost. Selling more than the tracked balance removes all cost.
 */
export function applySell(p: PositionState, tokens: bigint, quoteReceived: bigint): PositionState {
  const before = p.balance;
  const removed = before <= 0n ? p.cost : tokens >= before ? p.cost : (p.cost * tokens) / before;
  return {
    ...p,
    balance: before - tokens > 0n ? before - tokens : 0n,
    cost: p.cost - removed,
    realized: p.realized + quoteReceived - removed,
    sold: p.sold + quoteReceived,
    sells: p.sells + 1,
  };
}

/**
 * Token movement without a trade: incoming tokens have zero cost basis and mark the position
 * `transfer_in`; outgoing tokens take their share of the cost basis with them (no realized PnL).
 */
export function applyTransfer(p: PositionState, delta: bigint): PositionState {
  if (delta === 0n) return p;
  if (delta > 0n) return { ...p, balance: p.balance + delta, transferIn: true };
  const out = -delta;
  const before = p.balance;
  const removed = before <= 0n || out >= before ? p.cost : (p.cost * out) / before;
  return { ...p, balance: before - out > 0n ? before - out : 0n, cost: p.cost - removed };
}

/** Average cost of one whole token in DEGEN. */
export function avgCost(p: PositionState, decimals: number): string {
  return p.balance > 0n ? priceOf(p.cost, p.balance, decimals) : '0';
}

// ------------------------------------------------------------------ candles

export const TF_MS = {
  '1s': 1_000,
  '15s': 15_000,
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
} as const;
export type Tf = keyof typeof TF_MS;
export const DB_TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const satisfies readonly Tf[];
export const SHORT_TIMEFRAMES = ['1s', '15s'] as const satisfies readonly Tf[];
export const ALL_TIMEFRAMES = [...SHORT_TIMEFRAMES, ...DB_TIMEFRAMES] as const;

export const bucketStart = (tsMs: number, tf: Tf): number =>
  Math.floor(tsMs / TF_MS[tf]) * TF_MS[tf];

export interface CandleAcc {
  t: number;
  o: string;
  h: string;
  l: string;
  c: string;
  /** DEGEN */
  v: string;
  n: number;
}

/** Folds a trade (in time order) into a candle; `prev` may be undefined for a new bucket. */
export function foldCandle(
  prev: CandleAcc | undefined,
  t: number,
  price: string,
  volume: string,
): CandleAcc {
  if (!prev) return { t, o: price, h: price, l: price, c: price, v: volume, n: 1 };
  return {
    t,
    o: prev.o,
    h: maxDec(prev.h, price),
    l: minDec(prev.l, price),
    c: price,
    v: addDec(prev.v, volume),
    n: prev.n + 1,
  };
}

/** Merges a candle computed for a bucket from new trades into the stored one. */
export function mergeCandle(stored: CandleAcc | undefined, fresh: CandleAcc): CandleAcc {
  if (!stored) return fresh;
  return {
    t: fresh.t,
    o: stored.o,
    h: maxDec(stored.h, fresh.h),
    l: minDec(stored.l, fresh.l),
    c: fresh.c,
    v: addDec(stored.v, fresh.v),
    n: stored.n + fresh.n,
  };
}

// ------------------------------------------------------------------ trending and pulse

export interface TrendingWeights {
  volume: number;
  txns: number;
  makers: number;
  change: number;
  /** Tokens younger than this are not penalized. */
  ageFreeHours: number;
  agePenaltyPerHour: number;
  agePenaltyMax: number;
}

export const DEFAULT_TRENDING: TrendingWeights = {
  volume: 0.35,
  txns: 0.25,
  makers: 0.25,
  change: 0.15,
  ageFreeHours: 6,
  agePenaltyPerHour: 0.05,
  agePenaltyMax: 1.5,
};

/** P06 §3: score = 0.35·log1p(volume) + 0.25·log1p(txns) + 0.25·log1p(makers) + 0.15·clamp(change, −50, 200)/100 − age_penalty. */
export function trendingScore(
  s: { volumeQuote: string; txns: number; makers: number; changePct: string; ageMs: number },
  w: TrendingWeights = DEFAULT_TRENDING,
): number {
  const vol = Math.max(0, Number(s.volumeQuote));
  const change = Math.min(200, Math.max(-50, Number(s.changePct)));
  const ageH = s.ageMs / 3_600_000;
  const penalty = Math.min(
    w.agePenaltyMax,
    Math.max(0, ageH - w.ageFreeHours) * w.agePenaltyPerHour,
  );
  const score =
    w.volume * Math.log1p(vol) +
    w.txns * Math.log1p(Math.max(0, s.txns)) +
    w.makers * Math.log1p(Math.max(0, s.makers)) +
    (w.change * change) / 100 -
    penalty;
  return Number.isFinite(score) ? score : 0;
}

export interface PulseThresholds {
  newMaxAgeMin: number;
  newMaxProgressBps: number;
  stretchMinProgressBps: number;
  migratedMaxAgeHours: number;
  limit: number;
}

export const DEFAULT_PULSE: PulseThresholds = {
  newMaxAgeMin: 60,
  newMaxProgressBps: 6000,
  stretchMinProgressBps: 6000,
  migratedMaxAgeHours: 24,
  limit: 100,
};

export type PulseCol = 'new' | 'stretch' | 'migrated';

/** Pulse column of a launchpad token, or null when it is in none (P06 §3). */
export function pulseColumn(
  t: {
    onCurve: boolean;
    progressBps: number;
    createdAt: number;
    graduatedAt: number | null;
    hidden: boolean;
  },
  now: number,
  th: PulseThresholds = DEFAULT_PULSE,
): PulseCol | null {
  if (t.hidden) return null;
  if (t.onCurve) {
    if (t.progressBps >= th.stretchMinProgressBps) return 'stretch';
    if (now - t.createdAt <= th.newMaxAgeMin * 60_000 && t.progressBps < th.newMaxProgressBps)
      return 'new';
    return null;
  }
  if (t.graduatedAt !== null && now - t.graduatedAt <= th.migratedMaxAgeHours * 3_600_000)
    return 'migrated';
  return null;
}

// ------------------------------------------------------------------ NFT rarity

export interface RarityInput {
  id: string;
  attributes: Array<{ trait_type: string; value: string }>;
}

/**
 * Rarity = Σ 1/freq over the item's traits (freq = count of the value / items), higher is rarer.
 * Rank 1 is the rarest; ties go to the lower id.
 */
export function rarity(
  items: readonly RarityInput[],
): Map<string, { score: number; rank: number }> {
  const n = items.length;
  const counts = new Map<string, number>();
  const key = (a: { trait_type: string; value: string }) => `${a.trait_type}\u0000${a.value}`;
  for (const it of items)
    for (const a of it.attributes) counts.set(key(a), (counts.get(key(a)) ?? 0) + 1);
  const scored = items.map((it) => ({
    id: it.id,
    score: it.attributes.reduce((s, a) => s + n / (counts.get(key(a)) ?? n), 0),
  }));
  scored.sort((a, b) => b.score - a.score || compareIds(a.id, b.id));
  return new Map(scored.map((s, i) => [s.id, { score: s.score, rank: i + 1 }]));
}

const compareIds = (a: string, b: string): number => {
  const x = BigInt(/^\d+$/.test(a) ? a : '0');
  const y = BigInt(/^\d+$/.test(b) ? b : '0');
  return x === y ? a.localeCompare(b) : x < y ? -1 : 1;
};
