/**
 * Token metadata the swap screens need for any denom: the native coin (from @degen/config), x/token
 * tokens (`t/{TA}`, from the indexer, the chain as fallback) and LP shares (`amm/{id}`).
 */
import { BRAND, DENOM } from '@degen/config';
import { cleanText, denomFromTA, isTA, poolIdFromLpDenom, taFromDenom } from '@degen/sdk';
import type { Denom, Token } from '@degen/types';

/** The fields of `Token` (02 §2) the swap UI reads. */
export type SwapToken = Pick<
  Token,
  | 'ta'
  | 'denom'
  | 'symbol'
  | 'name'
  | 'decimals'
  | 'image'
  | 'origin'
  | 'status'
  | 'hidden'
  | 'verified'
  | 'creator'
  | 'totalSupply'
>;

/** The native coin as a token row. Its symbol and decimals come from chain.json. */
export const NATIVE_TOKEN: SwapToken = {
  ta: null,
  denom: DENOM.base,
  symbol: DENOM.display,
  name: `${BRAND.name} native coin`,
  decimals: DENOM.exponent,
  image: null,
  origin: 'native',
  status: 'none',
  hidden: false,
  verified: true,
  creator: null,
  totalSupply: '0',
};

export const isNative = (denom: string): boolean => denom === DENOM.base;

/** Narrows any Token-like object to the fields the swap UI keeps. */
export function toSwapToken(t: SwapToken): SwapToken {
  return {
    ta: t.ta,
    denom: t.denom,
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    image: t.image,
    origin: t.origin,
    status: t.status,
    hidden: t.hidden,
    verified: t.verified,
    creator: t.creator,
    totalSupply: t.totalSupply,
  };
}

/** Display symbol: cleaned untrusted text (03 §6), never empty. */
export function displaySymbol(t: Pick<SwapToken, 'symbol' | 'denom'> | null | undefined): string {
  if (!t) return '—';
  const lp = poolIdFromLpDenom(t.denom);
  if (lp !== null) return `LP${lp}`;
  return cleanText(t.symbol, 12) || '???';
}

/**
 * Accepts what a user (or a deep link) may give for a token: a denom (`udegen`, `t/{TA}`,
 * `ibc/…`), a bare TA, or the native display symbol. Returns the denom or null.
 */
export function parseDenomInput(raw: string | null | undefined): Denom | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  if (v === DENOM.base || v.toUpperCase() === DENOM.display.toUpperCase()) return DENOM.base;
  const ta = taFromDenom(v) ?? (isTA(v) ? v : null);
  if (ta) return denomFromTA(ta);
  if (/^ibc\/[A-F0-9]{64}$/i.test(v)) return `ibc/${v.slice(4).toUpperCase()}`;
  return null;
}

/** Tokens a user may trade here: no LP shares. */
export const isTradableDenom = (denom: string): boolean =>
  denom === DENOM.base || taFromDenom(denom) !== null || denom.startsWith('ibc/');

/** Orders a pool pair for display: DEGEN second ("PEPE / DEGEN"), otherwise chain order. */
export function displayPair<T extends { denom: string }>(a: T, b: T): [T, T] {
  if (isNative(a.denom)) return [b, a];
  return [a, b];
}
