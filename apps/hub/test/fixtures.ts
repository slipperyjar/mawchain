import type { NftActivity, NftCollection, Pool, TokenWithStats, Trade } from '@degen/types';

const W = { '5m': '0', '1h': '0', '6h': '0', '24h': '0' } as const;
const TX = {
  '5m': { buys: 0, sells: 0 },
  '1h': { buys: 0, sells: 0 },
  '6h': { buys: 0, sells: 0 },
  '24h': { buys: 0, sells: 0 },
};
const MK = { '5m': 0, '1h': 0, '6h': 0, '24h': 0 };

export function token(
  i: number,
  createdAt: number,
  over: Partial<TokenWithStats> = {},
): TokenWithStats {
  const ta = `maw1ta${String(i).padStart(4, '0')}`;
  return {
    ta,
    denom: `factory/${ta}/coin`,
    symbol: `C${i}`,
    name: `Coin ${i}`,
    image: null,
    decimals: 6,
    creator: 'maw1creator',
    creatorName: null,
    createdAt,
    stats: {
      ta,
      priceQuote: '0',
      priceUsdSim: null,
      mcapQuote: '0',
      liquidityQuote: '0',
      holders: 1,
      change: { ...W },
      volumeQuote: { ...W },
      txns: TX,
      makers: MK,
      curve: null,
      topPoolId: null,
      risk: {},
      athPriceQuote: '0',
      updatedAt: createdAt,
    },
    ...over,
  } as unknown as TokenWithStats;
}

export function pool(id: number, volume: string): Pool {
  return {
    id,
    denom0: 'udegen',
    denom1: `factory/x${id}/coin`,
    reserve0: '1',
    reserve1: '1',
    feeBps: 30,
    lpDenom: `lp/${id}`,
    totalShares: '1',
    source: 'user',
    creator: 'maw1c',
    createdAt: 0,
    stats: { tvlQuote: '0', volumeQuote24h: volume, feesQuote24h: '0', aprPct: null },
  };
}

export function collection(address: string, sales24h: number, volume24h: string): NftCollection {
  return {
    address,
    name: `Drop ${address}`,
    symbol: 'D',
    description: '',
    image: null,
    creator: 'maw1c',
    creatorName: null,
    royaltyBps: 0,
    maxSupply: 100,
    minted: 1,
    transferable: true,
    revealed: true,
    phases: [],
    activePhase: null,
    stats: {
      floor: null,
      volume24h,
      volumeAll: volume24h,
      owners: 1,
      listed: 0,
      sales24h,
      change24hPct: null,
    },
    hidden: false,
    verified: false,
  };
}

export function trade(
  id: string,
  ts: number,
  quoteAmount: string,
  over: Partial<Trade> = {},
): Trade {
  return {
    id,
    height: 1,
    txHash: 'AB',
    ts,
    ta: 'maw1ta0001',
    venue: 'curve',
    poolId: null,
    side: 'buy',
    trader: 'maw1trader',
    traderName: null,
    tokenAmount: '1',
    quoteAmount,
    priceQuote: '0',
    mcapQuote: '0',
    app: 'pump',
    tags: [],
    ...over,
  };
}

export function mint(id: string, ts: number): NftActivity {
  return {
    id,
    ts,
    txHash: 'CD',
    kind: 'mint',
    collection: 'maw1drop',
    nftId: '7',
    from: null,
    to: 'maw1minter',
    price: '5000000',
  };
}
