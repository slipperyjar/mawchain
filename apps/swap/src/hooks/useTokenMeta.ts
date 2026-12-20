/**
 * Token metadata for one denom: the native coin from config, x/token tokens from the indexer
 * (live stats over `token:{ta}`), with the chain's x/token registry as the fallback for a token
 * the indexer has not seen yet (a TA pasted seconds after creation).
 */
import { useQuery } from '@tanstack/react-query';
import { useDegen, useToken, useTokenStats } from '@degen/react';
import { ApiError, Origin, poolIdFromLpDenom, taFromDenom, type DegenClient } from '@degen/sdk';
import type { Token, TokenStats } from '@degen/types';
import { NATIVE_TOKEN, isNative, toSwapToken, type SwapToken } from '../lib/tokens.ts';

const ORIGINS: Partial<Record<number, Token['origin']>> = {
  [Origin.LAUNCHPAD]: 'launchpad',
  [Origin.STANDARD]: 'standard',
  [Origin.BRIDGE]: 'bridge',
  [Origin.IBC]: 'ibc',
};

/** x/token registry entry (+ curve state) as a SwapToken, for tokens the indexer lacks. */
export async function chainToken(client: DegenClient, denom: string): Promise<SwapToken | null> {
  const ta = taFromDenom(denom);
  const t = await client.getToken(ta ?? denom);
  if (!t) return null;
  const origin = ORIGINS[t.origin] ?? 'standard';
  let status: Token['status'] = 'none';
  if (origin === 'launchpad' && ta) {
    const c = await client.getCurve(ta);
    status = c && !c.curve.complete ? 'curve' : 'graduated';
  }
  return {
    ta: t.ta || null,
    denom: t.denom,
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    image: t.metadata?.imageUri?.startsWith('https://') ? t.metadata.imageUri : null,
    origin,
    status,
    hidden: false,
    verified: false,
    creator: t.creator || null,
    totalSupply: t.totalSupply,
  };
}

export interface TokenMeta {
  token: SwapToken | null;
  stats: TokenStats | null;
  isLoading: boolean;
  /** neither the indexer nor the chain knows this denom */
  notFound: boolean;
}

export function lpToken(denom: string): SwapToken | null {
  const id = poolIdFromLpDenom(denom);
  if (id === null) return null;
  return {
    ...NATIVE_TOKEN,
    denom,
    symbol: `LP${id}`,
    name: `Pool #${id} LP share`,
    origin: 'standard',
    verified: false,
  };
}

/**
 * `live: false` skips the `token:{ta}` subscription (long lists: pool rows, positions); both
 * variants share one query cache entry, so a live hook elsewhere still updates the row.
 */
export function useTokenMeta(
  denom: string | null | undefined,
  opts: { live?: boolean } = {},
): TokenMeta {
  const { client } = useDegen();
  const live = opts.live ?? true;
  const ta = denom ? taFromDenom(denom) : null;
  const streamed = useTokenStats(live ? ta : null);
  const polled = useToken(live ? null : ta);
  const indexed = live
    ? streamed
    : { ...polled, stats: (polled.token?.stats ?? null) as TokenStats | null };
  const missing =
    !!denom &&
    !isNative(denom) &&
    poolIdFromLpDenom(denom) === null &&
    (ta === null || (indexed.error instanceof ApiError && indexed.error.status === 404));
  const fallback = useQuery({
    queryKey: ['swap', 'chainToken', denom ?? ''],
    queryFn: () => chainToken(client, denom as string),
    enabled: missing,
    staleTime: 30_000,
  });

  if (!denom) return { token: null, stats: null, isLoading: false, notFound: false };
  if (isNative(denom))
    return { token: NATIVE_TOKEN, stats: null, isLoading: false, notFound: false };
  const lp = lpToken(denom);
  if (lp) return { token: lp, stats: null, isLoading: false, notFound: false };
  if (indexed.token)
    return {
      token: toSwapToken(indexed.token),
      stats: indexed.stats,
      isLoading: false,
      notFound: false,
    };
  if (missing) {
    return {
      token: fallback.data ?? null,
      stats: null,
      isLoading: fallback.isLoading,
      notFound: fallback.isSuccess && fallback.data === null,
    };
  }
  return { token: null, stats: null, isLoading: indexed.isLoading, notFound: false };
}
