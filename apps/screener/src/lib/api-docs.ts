/**
 * Content of the `/api` page (P12 §1): the public, unauthenticated part of the Indexer API from
 * 02 §3–§4, its limits and `curl` examples. The base URL comes from the network config.
 */
import { DENOM } from '@degen/config';
import { WS_LIMITS } from '@degen/types';

export interface ApiParam {
  name: string;
  values: string;
}

export interface ApiEndpoint {
  path: string;
  returns: string;
  note: string;
  params?: ApiParam[];
  /** example path (with a sample token address substituted by the page) */
  example: string;
}

export interface ApiGroup {
  id: string;
  title: string;
  endpoints: ApiEndpoint[];
}

/** Sample address placeholder replaced with a live TA on the page. */
export const TA_PLACEHOLDER = '{ta}';

export const API_GROUPS: ApiGroup[] = [
  {
    id: 'tokens',
    title: 'Tokens',
    endpoints: [
      {
        path: '/tokens',
        returns: 'Page<TokenWithStats>',
        note: 'All tokens with live stats, cursor pages of up to 200. Hidden tokens are left out.',
        params: [
          {
            name: 'sort',
            values:
              'trending | new | mcap | volume24h | change5m | change1h | change6h | change24h',
          },
          { name: 'window', values: 'm5 | h1 | h6 | h24 (trending window, default h1)' },
          { name: 'order', values: 'desc | asc' },
          { name: 'status', values: 'curve | graduated | all' },
          { name: 'cursor, limit', values: 'opaque cursor from `next`, 1..200' },
        ],
        example: '/tokens?sort=trending&window=h1&limit=50',
      },
      {
        path: '/tokens/{ta}',
        returns: 'TokenWithStats',
        note: 'One token: metadata, curve state, prices, windows, risk.',
        example: `/tokens/${TA_PLACEHOLDER}`,
      },
      {
        path: '/tokens/{ta}/trades',
        returns: 'Page<Trade>',
        note: 'Trades, newest first.',
        params: [
          { name: 'side', values: 'buy | sell' },
          { name: 'trader', values: 'address' },
          { name: 'minQuote', values: 'udegen, integer' },
        ],
        example: `/tokens/${TA_PLACEHOLDER}/trades?limit=20`,
      },
      {
        path: '/tokens/{ta}/candles',
        returns: 'Candle[]',
        note: 'Up to 1500 candles. 1s and 15s cover the last 30 minutes only.',
        params: [
          { name: 'tf', values: '1s | 15s | 1m | 5m | 15m | 1h | 4h | 1d' },
          { name: 'from, to', values: 'unix ms' },
        ],
        example: `/tokens/${TA_PLACEHOLDER}/candles?tf=15m`,
      },
      {
        path: '/tokens/{ta}/holders',
        returns: 'Holder[]',
        note: 'Top holders with tags (creator, curve, pool, sniper, bundler, insider).',
        example: `/tokens/${TA_PLACEHOLDER}/holders?limit=100`,
      },
      {
        path: '/tokens/{ta}/top-traders',
        returns: 'TopTrader[]',
        note: `Traders by PnL in ${DENOM.display}.`,
        example: `/tokens/${TA_PLACEHOLDER}/top-traders?limit=50`,
      },
      {
        path: '/tokens/{ta}/pools',
        returns: 'Pool[]',
        note: 'AMM pools of the token (after graduation).',
        example: `/tokens/${TA_PLACEHOLDER}/pools`,
      },
      {
        path: '/tokens/{ta}/profile',
        returns: 'TokenProfile | null',
        note: 'Banner, links and the boost score set by the creator.',
        example: `/tokens/${TA_PLACEHOLDER}/profile`,
      },
    ],
  },
  {
    id: 'market',
    title: 'Market',
    endpoints: [
      {
        path: '/trending',
        returns: 'TokenWithStats[]',
        note: 'Trending tokens for a window. Boosts never change this list.',
        params: [
          { name: 'window', values: 'm5 | h1 | h6 | h24' },
          { name: 'limit', values: '1..100' },
        ],
        example: '/trending?window=h1&limit=20',
      },
      {
        path: '/stats/market',
        returns: 'MarketStats',
        note: 'Network totals over the last 24 hours: volume, trades, traders, new tokens, graduations.',
        example: '/stats/market',
      },
      {
        path: '/boosts',
        returns: 'BoostedToken[]',
        note: 'Tokens with a live boost score, highest first. Display only.',
        params: [{ name: 'limit', values: '1..50' }],
        example: '/boosts?limit=10',
      },
      {
        path: '/pulse',
        returns: 'TokenWithStats[]',
        note: 'Launchpad columns: fresh coins, the final stretch and recent graduations.',
        params: [
          { name: 'col', values: 'new | stretch | migrated' },
          { name: 'minMcap, maxMcap, minHolders, maxCreatorPct, hasSocials, q', values: 'filters' },
        ],
        example: '/pulse?col=migrated',
      },
      {
        path: '/pools',
        returns: 'Page<Pool>',
        note: 'AMM pools.',
        params: [{ name: 'sort', values: 'tvl | volume24h | new' }],
        example: '/pools?sort=tvl',
      },
      {
        path: '/search',
        returns: 'SearchResult[]',
        note: 'Token address, symbol, name, address, name.degen, tx hash, height, pool.',
        params: [{ name: 'q', values: 'text' }],
        example: '/search?q=SMOKE',
      },
    ],
  },
  {
    id: 'network',
    title: 'Network and wallets',
    endpoints: [
      {
        path: '/status',
        returns: 'NetworkStatus',
        note: 'Height, block time, TPS, validators, indexer lag.',
        example: '/status',
      },
      {
        path: '/wallets/{addr}/portfolio',
        returns: 'Portfolio',
        note: 'Balances and PnL of an address.',
        example: '/wallets/{addr}/portfolio',
      },
      {
        path: '/wallets/{addr}/trades',
        returns: 'Page<Trade>',
        note: 'Trades of an address.',
        params: [{ name: 'ta', values: 'token address' }],
        example: '/wallets/{addr}/trades',
      },
    ],
  },
];

export interface WsChannelDoc {
  channel: string;
  data: string;
  rate: string;
}

export const WS_CHANNELS: WsChannelDoc[] = [
  { channel: 'status', data: 'NetworkStatus', rate: 'every 2 s' },
  { channel: 'tokens:new', data: 'TokenWithStats', rate: 'on creation' },
  { channel: 'token:{ta}', data: 'TokenStats', rate: 'at most once per second' },
  { channel: 'trades:{ta}', data: 'Trade', rate: 'every trade' },
  { channel: 'candles:{ta}:{tf}', data: 'Candle', rate: 'up to 4 per second' },
  {
    channel: 'pulse:new | pulse:stretch | pulse:migrated',
    data: '{op, item}',
    rate: '250 ms batches',
  },
];

export const API_LIMITS = {
  burstPerSecond: 60,
  perMinute: 600,
  pageMax: 200,
  candlesMax: 1500,
  wsSubscriptions: WS_LIMITS.maxSubscriptions,
  wsConnectionsPerIp: 50,
  wsIdleCloseS: WS_LIMITS.idleCloseMs / 1000,
  wsPingS: WS_LIMITS.serverPingMs / 1000,
} as const;

/** `curl` line for an example path; `base` is `network.api` (it already ends with `/v1`). */
export function curlFor(
  base: string,
  example: string,
  sample: { ta: string; addr: string },
): string {
  const path = example.replace(TA_PLACEHOLDER, sample.ta).replace('{addr}', sample.addr);
  return `curl -s '${base}${path}'`;
}
