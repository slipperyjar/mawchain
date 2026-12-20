/** Minimal, valid DTOs for unit tests (02 §2). Override only what a test cares about. */
import { deriveTA, toBech32 } from '@degen/sdk';
import type { Comment, CurveState, TokenStats, TokenWithStats, Trade } from '@degen/types';

const zeroWindows = <T>(v: T) => ({ m5: v, h1: v, h6: v, h24: v });

export const CREATOR = toBech32(Uint8Array.from({ length: 20 }, (_, i) => i + 1));
export const TA = deriveTA(CREATOR, '00'.repeat(32));

export function curveState(over: Partial<CurveState> = {}): CurveState {
  return {
    progressBps: 0,
    vQuote: '3000000000',
    vToken: '1073000000000000',
    rQuote: '0',
    rToken: '793100000000000',
    complete: false,
    graduatedPoolId: null,
    graduatedAt: null,
    creatorFeesAccrued: '0',
    ...over,
  };
}

export function stats(over: Partial<TokenStats> = {}): TokenStats {
  return {
    ta: TA,
    priceQuote: '0.000028',
    priceUsdSim: null,
    mcapQuote: '28000',
    liquidityQuote: '0',
    holders: 3,
    change: zeroWindows('0'),
    volumeQuote: zeroWindows('0'),
    txns: zeroWindows({ buys: 0, sells: 0 }),
    makers: zeroWindows(0),
    curve: curveState(),
    topPoolId: null,
    risk: {
      creatorPct: '0',
      top10Pct: '0',
      snipers: 0,
      snipersPct: '0',
      bundlePct: null,
      insidersPct: null,
      creatorSold: false,
    },
    athPriceQuote: '0.000028',
    updatedAt: 1_000,
    ...over,
  };
}

export function withTxns(s: TokenStats, buys: number, sells: number, updatedAt: number) {
  return { ...s, txns: { ...s.txns, h24: { buys, sells } }, updatedAt };
}

export function token(over: Partial<TokenWithStats> = {}): TokenWithStats {
  const ta = over.ta === undefined ? TA : over.ta;
  return {
    ta,
    denom: ta ?? 'udegen',
    symbol: 'TRENCH',
    name: 'Trench Rat',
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
    createdHeight: 1,
    status: 'curve',
    hidden: false,
    verified: false,
    replies: 0,
    nsfwReports: 0,
    ...over,
    stats: over.stats ?? stats({ ta: ta ?? TA }),
  };
}

export function comment(over: Partial<Comment> & { id: string }): Comment {
  return {
    ta: TA,
    author: CREATOR,
    authorName: null,
    body: 'gm',
    imageUrl: null,
    parentId: null,
    likes: 0,
    likedByMe: false,
    createdAt: 0,
    ...over,
  };
}

export function trade(over: Partial<Trade> = {}): Trade {
  return {
    id: '10:0:0',
    height: 10,
    txHash: 'AB'.repeat(32),
    ts: 5_000,
    ta: TA,
    venue: 'curve',
    poolId: null,
    side: 'buy',
    trader: CREATOR,
    traderName: null,
    tokenAmount: '1500000000000',
    quoteAmount: '50000000',
    priceQuote: '0.00003',
    mcapQuote: '30000',
    app: 'pump',
    tags: [],
    ...over,
  };
}
