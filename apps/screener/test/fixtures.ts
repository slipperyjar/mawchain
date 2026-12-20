/** Test tokens: valid TAs derived from a seed, stats with every window filled. */
import { toBech32 } from '@degen/sdk/address';
import { deriveTA } from '@degen/sdk/ta';
import type { TokenStats, TokenWithStats, Window } from '@degen/types';

const W = <V>(v: V): Record<Window, V> => ({ m5: v, h1: v, h6: v, h24: v });

export const CREATOR = toBech32(new Uint8Array(20).fill(7));
export const OTHER = toBech32(new Uint8Array(20).fill(9));

export function taOf(n: number): string {
  return deriveTA(CREATOR, n.toString(16).padStart(64, '0'));
}

export function stats(over: Partial<TokenStats> = {}): TokenStats {
  return {
    ta: taOf(1),
    priceQuote: '0.0125',
    priceUsdSim: null,
    mcapQuote: '12500',
    liquidityQuote: '3.5',
    holders: 6,
    change: W('0'),
    volumeQuote: W('3.5'),
    txns: W({ buys: 5, sells: 1 }),
    makers: W(5),
    curve: null,
    topPoolId: null,
    risk: {
      creatorPct: '0.008',
      top10Pct: '0.038',
      snipers: 3,
      snipersPct: '0.025',
      bundlePct: '0.02',
      insidersPct: '0.004',
      creatorSold: false,
    },
    athPriceQuote: '0.0125',
    updatedAt: 1_000,
    ...over,
  };
}

export function token(
  n = 1,
  over: Partial<TokenWithStats> = {},
  s: Partial<TokenStats> = {},
): TokenWithStats {
  const ta = taOf(n);
  return {
    ta,
    denom: `t/${ta}`,
    symbol: `TKN${n}`,
    name: `Token ${n}`,
    decimals: 6,
    image: null,
    imageSha256: null,
    description: null,
    socials: {},
    creator: CREATOR,
    creatorName: null,
    origin: 'launchpad',
    originChain: null,
    originAddress: null,
    totalSupply: '1000000000000000',
    createdAt: 0,
    createdHeight: 100,
    status: 'curve',
    hidden: false,
    verified: false,
    stats: stats({ ta, ...s }),
    ...over,
  };
}
