/**
 * Position and PnL of a trading wallet in one token (P13 §3): the same average-cost rules as the
 * indexer (`services/shared/src/calc.ts`, P06 §3), so a position folded here from the wallet's trades
 * equals the indexer's `Position` (checked on fixtures in `test/position.test.ts`).
 *
 * - a buy adds what the trader paid (fees included) to the cost basis;
 * - a sell removes `cost × sold / balance` (floor) and realizes `received − removed`;
 * - tokens that moved without a trade carry zero cost (`transferIn`), outgoing ones take their share.
 *
 * Everything is BigInt in base units (udegen for quote); prices are Dec strings. No float.
 */
import { DENOM } from '@degen/config';
import { fromScaled, ratioToDec, toScaled, DEC_PRECISION } from '@degen/sdk/amount';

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

/** Sell: realizes PnL proportionally; selling more than the tracked balance removes all cost. */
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

/** Token movement without a trade (deposit of tokens, transfer out). */
export function applyTransfer(p: PositionState, delta: bigint): PositionState {
  if (delta === 0n) return p;
  if (delta > 0n) return { ...p, balance: p.balance + delta, transferIn: true };
  const out = -delta;
  const before = p.balance;
  const removed = before <= 0n || out >= before ? p.cost : (p.cost * out) / before;
  return { ...p, balance: before - out > 0n ? before - out : 0n, cost: p.cost - removed };
}

/** The part of a trade the position needs (indexer `Trade` DTO, or an optimistic pending trade). */
export interface TradeLike {
  /** indexer id `${height}:${txIndex}:${eventIndex}`; pending trades use `pending:{n}` */
  id: string;
  side: 'buy' | 'sell';
  /** base units of the token */
  tokenAmount: string;
  /** udegen paid (buy) or received (sell) */
  quoteAmount: string;
}

function idParts(id: string): [number, number, number] | null {
  const m = /^(\d+):(\d+):(\d+)$/.exec(id);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Chain order of trades: by height, tx index, event index; pending trades (no height) last. */
export function compareTradeOrder(a: Pick<TradeLike, 'id'>, b: Pick<TradeLike, 'id'>): number {
  const x = idParts(a.id);
  const y = idParts(b.id);
  if (x && y) return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  if (x) return -1;
  if (y) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Folds trades (any order; sorted here, duplicates by id dropped) into a position. */
export function foldTrades(
  trades: readonly TradeLike[],
  start: PositionState = emptyPosition(),
): PositionState {
  const seen = new Set<string>();
  const sorted = trades
    .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
    .sort(compareTradeOrder);
  let p = start;
  for (const t of sorted) {
    const tokens = BigInt(t.tokenAmount);
    const quote = BigInt(t.quoteAmount);
    p = t.side === 'buy' ? applyBuy(p, tokens, quote) : applySell(p, tokens, quote);
  }
  return p;
}

/**
 * Brings the folded balance to the chain balance: the difference moved without a trade (a token
 * deposit, a transfer out), exactly like the indexer's per-tx bank delta. Skip while trades are
 * pending: their tokens are not on chain yet.
 */
export function reconcile(p: PositionState, chainBalance: bigint | null): PositionState {
  if (chainBalance === null) return p;
  return applyTransfer(p, chainBalance - p.balance);
}

const pow10 = (n: number): bigint => 10n ** BigInt(n);

/** udegen value of `tokens` at `price` (DEGEN per whole token), truncated like the indexer. */
export function valueQuoteBase(price: string, tokens: bigint, decimals: number): bigint {
  if (tokens <= 0n) return 0n;
  return (
    (toScaled(price, DEC_PRECISION) * tokens * pow10(DENOM.exponent)) /
    (pow10(decimals) * pow10(DEC_PRECISION))
  );
}

/** Price of one whole token in DEGEN for `quote` udegen and `tokens` base units. */
export function priceOf(quote: bigint, tokens: bigint, decimals: number): string {
  if (tokens <= 0n) return '0';
  return ratioToDec(quote * pow10(decimals), tokens * pow10(DENOM.exponent));
}

/** udegen → DEGEN Dec string. */
export const quoteDec = (udegen: bigint): string => fromScaled(udegen, DENOM.exponent);

/** Signed percent `part / whole × 100` with 2 fraction digits, or null when `whole` is 0. */
export function pctOf(part: bigint, whole: bigint): string | null {
  if (whole <= 0n) return null;
  return ratioToDec(part * 100n, whole, 2);
}

export interface PositionView {
  balance: bigint;
  /** udegen */
  cost: bigint;
  value: bigint;
  realized: bigint;
  unrealized: bigint;
  /** invested (all buys) and withdrawn (all sells), udegen */
  bought: bigint;
  sold: bigint;
  /** DEGEN per whole token, '0' without a balance */
  avgCost: string;
  unrealizedPct: string | null;
  /** (realized + unrealized) / invested */
  totalPct: string | null;
  buys: number;
  sells: number;
}

/** What the position panel shows, at the live price. */
export function positionView(
  p: PositionState,
  price: string | null,
  decimals: number,
): PositionView {
  const value = price ? valueQuoteBase(price, p.balance, decimals) : 0n;
  const unrealized = p.balance > 0n ? value - p.cost : 0n;
  return {
    balance: p.balance,
    cost: p.cost,
    value,
    realized: p.realized,
    unrealized,
    bought: p.bought,
    sold: p.sold,
    avgCost: p.balance > 0n ? priceOf(p.cost, p.balance, decimals) : '0',
    unrealizedPct: p.balance > 0n ? pctOf(unrealized, p.cost) : null,
    totalPct: pctOf(p.realized + unrealized, p.bought),
    buys: p.buys,
    sells: p.sells,
  };
}

/** Sums positions of several wallets in one token (the multi-wallet view). */
export function sumPositions(list: readonly PositionState[]): PositionState {
  return list.reduce<PositionState>(
    (acc, p) => ({
      balance: acc.balance + p.balance,
      cost: acc.cost + p.cost,
      realized: acc.realized + p.realized,
      bought: acc.bought + p.bought,
      sold: acc.sold + p.sold,
      buys: acc.buys + p.buys,
      sells: acc.sells + p.sells,
      transferIn: acc.transferIn || p.transferIn,
    }),
    emptyPosition(),
  );
}
