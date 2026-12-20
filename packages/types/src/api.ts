// Verbatim copy of docs/knowledge/02-interfaces.md §2. Do not edit here: change 02 first,
// add a §13 changelog entry, bump the minor version of @degen/types and list the affected blocks.
// test/verbatim.test.ts fails if this file and 02 drift apart.

export type Address = string;        // maw1… (20 bytes)
export type TokenAddress = string;   // maw1… (32 bytes)
export type Denom = string;          // 'udegen' | `t/${TokenAddress}` | `amm/${number}` | `ibc/${string}`
export type Amount = string;         // integer, base units
export type Dec = string;            // decimal string
export type UnixMs = number;
export type Window = 'm5' | 'h1' | 'h6' | 'h24';
export type Timeframe = '1s' | '15s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
export type AppId = 'wallet'|'swap'|'pump'|'trade'|'screener'|'nft'|'bridge'|'names'|'faucet'|'quests'|'bot';

export interface Page<T> { items: T[]; next: string | null }

export interface Token {
  ta: TokenAddress | null;            // null only for udegen
  denom: Denom;
  symbol: string; name: string; decimals: number;
  image: string | null; imageSha256: string | null;
  description: string | null;
  socials: { x?: string; telegram?: string; website?: string };
  creator: Address | null; creatorName: string | null;
  origin: 'native' | 'launchpad' | 'standard' | 'bridge' | 'ibc';
  originChain: string | null; originAddress: string | null;
  totalSupply: Amount;
  createdAt: UnixMs; createdHeight: number;
  status: 'curve' | 'graduated' | 'amm' | 'none';
  hidden: boolean;                     // moderation (§11)
  verified: boolean;                   // curated list
  replies?: number;                    // visible comments in the token thread (P11)
  nsfwReports?: number;                // distinct reporters with an open 'nsfw' report (§11, P11)
}

export interface CurveState {
  progressBps: number;
  vQuote: Amount; vToken: Amount; rQuote: Amount; rToken: Amount;
  complete: boolean; graduatedPoolId: number | null; graduatedAt: UnixMs | null;
  creatorFeesAccrued: Amount;
}

export interface TokenRisk {
  creatorPct: Dec; top10Pct: Dec;
  snipers: number; snipersPct: Dec;
  bundlePct: Dec | null; insidersPct: Dec | null;
  creatorSold: boolean;
}

export interface TokenStats {
  ta: TokenAddress;
  priceQuote: Dec; priceUsdSim: Dec | null;
  mcapQuote: Dec; liquidityQuote: Dec;
  holders: number;
  change: Record<Window, Dec>;                      // percent, signed
  volumeQuote: Record<Window, Dec>;
  txns: Record<Window, { buys: number; sells: number }>;
  makers: Record<Window, number>;
  volumeBuyQuote?: Record<Window, Dec>;             // buy side of volumeQuote (P12)
  buyers?: Record<Window, number>;                  // distinct buying makers (P12)
  sellers?: Record<Window, number>;                 // distinct selling makers (P12)
  curve: CurveState | null;
  topPoolId: number | null;
  risk: TokenRisk;
  athPriceQuote: Dec;
  updatedAt: UnixMs;
}

export type TokenWithStats = Token & { stats: TokenStats };

export interface Pool {
  id: number; denom0: Denom; denom1: Denom;
  reserve0: Amount; reserve1: Amount; feeBps: number;
  lpDenom: Denom; totalShares: Amount;
  source: 'user' | 'graduation'; creator: Address; createdAt: UnixMs;
  stats: { tvlQuote: Dec; volumeQuote24h: Dec; feesQuote24h: Dec; aprPct: Dec | null };
}

export interface Trade {
  id: string;                          // `${height}:${txIndex}:${eventIndex}`
  height: number; txHash: string; ts: UnixMs;
  ta: TokenAddress; venue: 'curve' | 'amm'; poolId: number | null;
  side: 'buy' | 'sell';
  trader: Address; traderName: string | null;
  tokenAmount: Amount; quoteAmount: Amount;   // quote = udegen, net for user
  priceQuote: Dec; mcapQuote: Dec;
  app: AppId | null;
  tags: Array<'creator' | 'sniper' | 'bundler' | 'insider' | 'tracked'>;
}

export interface Candle { t: UnixMs; o: Dec; h: Dec; l: Dec; c: Dec; v: Dec; n: number } // v = quote volume

export interface Holder {
  address: Address; name: string | null;
  balance: Amount; pct: Dec;
  tags: Array<'creator' | 'curve' | 'pool' | 'burn' | 'module' | 'sniper' | 'bundler' | 'insider'>;
}

export interface TopTrader {
  address: Address; name: string | null;
  boughtQuote: Dec; soldQuote: Dec; pnlQuote: Dec; balance: Amount; trades: number;
}

export interface Position {
  ta: TokenAddress; symbol: string; image: string | null; decimals: number;
  balance: Amount;
  avgCostQuote: Dec; costBasisQuote: Dec; valueQuote: Dec;
  realizedPnlQuote: Dec; unrealizedPnlQuote: Dec;
  boughtQuote: Dec; soldQuote: Dec; firstTradeAt: UnixMs; lastTradeAt: UnixMs;
}

export interface Portfolio {
  address: Address; name: string | null;
  native: Amount;
  positions: Position[];
  totals: { valueQuote: Dec; realizedPnlQuote: Dec; unrealizedPnlQuote: Dec };
}

export type ActivityKind =
  | 'send' | 'receive' | 'swap' | 'curve_buy' | 'curve_sell' | 'create_token' | 'graduated'
  | 'add_liquidity' | 'remove_liquidity' | 'nft_mint' | 'nft_buy' | 'nft_sell' | 'nft_list'
  | 'nft_offer' | 'name_register' | 'bridge_in' | 'bridge_out' | 'stake' | 'unstake' | 'claim' | 'other';

export interface Activity {
  id: string; height: number; txHash: string; ts: UnixMs; // txHash '' for block-level rows (x/bridge end-blocker mints)
  kind: ActivityKind; summary: string;               // human-readable English
  amounts: Array<{ denom: Denom; amount: Amount; dir: 'in' | 'out' }>;
  counterparty: Address | null; app: AppId | null; success: boolean;
}

export interface MintPhase {
  index: number; name: string; start: UnixMs; end: UnixMs | null;
  price: Amount; perWalletLimit: number; allowlist: boolean; minted: number;
}

export interface NftCollection {
  address: string; name: string; symbol: string; description: string;
  image: string | null; creator: Address; creatorName: string | null;
  royaltyBps: number; maxSupply: number; minted: number;
  transferable: boolean; revealed: boolean;
  phases: MintPhase[]; activePhase: number | null;
  stats: { floor: Amount | null; volume24h: Amount; volumeAll: Amount; owners: number; listed: number; sales24h: number; change24hPct: Dec | null; windows?: Record<NftWindow, NftWindowStats> };
  banner?: string | null;              // set by the creator, PUT /nft/collections/:addr/profile (P15)
  hidden: boolean; verified: boolean;
}

export interface NftItem {
  collection: string; id: string; owner: Address; ownerName: string | null;
  name: string; image: string | null;
  attributes: Array<{ trait_type: string; value: string; pct: Dec }>;
  rarityRank: number | null;
  listing: Listing | null; bestOffer: Offer | null; lastSale: Amount | null;
}

export interface Listing { id: number; collection: string; nftId: string; seller: Address; price: Amount; expiresAt: UnixMs | null; createdAt: UnixMs }
export interface Offer { id: number; kind: 'item' | 'collection'; collection: string; nftId: string | null; bidder: Address; pricePerItem: Amount; quantity: number; remaining: number; expiresAt: UnixMs | null }
export interface NftActivity { id: string; ts: UnixMs; txHash: string; kind: 'mint'|'list'|'cancel'|'sale'|'offer'|'transfer'; collection: string; nftId: string | null; from: Address | null; to: Address | null; price: Amount | null }
/** Trending windows of the Market home (P15). */
export type NftWindow = 'h1' | 'h24' | 'd7';
/** Sales inside a window; `changePct` is the average sale price against the window before it (null without sales in both). */
export interface NftWindowStats { volume: Amount; sales: number; changePct: Dec | null }
/** `GET /nft/collections/:addr/holders` (P15): `pct` of the minted supply. */
export interface NftHolder { address: Address; name: string | null; count: number; pct: Dec }
/** `GET /nft/collections/:addr/history` bucket (P15): the floor at the end of the bucket and the sales inside it. */
export interface NftHistoryPoint { t: UnixMs; floor: Amount | null; volume: Amount; sales: number }
/** `GET /nft/allowlists/:root` (P15): an allowlist published through `POST /media/collection` (§7). */
export interface NftAllowlist { root: string; uri: string; addresses: Address[] }
/** `POST /media/collection` (P15, §7): the published, immutable metadata folder of a collection. */
export interface NftCollectionUpload {
  tmpId: string; imageUri: string | null; baseUri: string | null; placeholderUri: string | null; count: number;
  allowlists: Array<{ root: string; uri: string; count: number }>;
}

export interface NameRecord {
  name: string;                        // without ".degen"
  owner: Address; expiresAt: UnixMs; inGrace: boolean;
  primaryFor: Address | null;
  records: { avatar?: string; x?: string; telegram?: string; website?: string; text?: string };
}

export interface BlockSummary { height: number; hash: string; time: UnixMs; proposer: string; proposerMoniker: string | null; txCount: number; gasUsed: number }
export interface TxSummary {
  hash: string; height: number; time: UnixMs; code: number; codespace: string | null;
  signer: Address; fee: Amount; gasUsed: number; gasWanted: number; memo: string; app: AppId | null;
  msgs: Array<{ typeUrl: string; summary: string }>;
}
export interface ValidatorInfo { operator: string; moniker: string; votingPower: Amount; commissionBps: number; uptimePct: Dec; jailed: boolean; status: 'bonded'|'unbonding'|'unbonded'; website: string | null }

export interface SearchResult { kind: 'token' | 'address' | 'tx' | 'block' | 'name' | 'collection' | 'pool'; id: string; label: string; sub: string | null; image: string | null }

export interface Comment { id: string; ta: TokenAddress; author: Address; authorName: string | null; body: string; imageUrl: string | null; parentId: string | null; likes: number; likedByMe: boolean; createdAt: UnixMs }
export interface Profile { address: Address; name: string | null; displayName: string | null; bio: string | null; avatar: string | null; x: { handle: string; linkedAt: UnixMs } | null; createdTokens: number; joinedAt: UnixMs }
export interface TokenProfile { ta: TokenAddress; banner: string | null; links: Array<{ label: string; url: string }>; updatedAt: UnixMs; boostScore: number }
/** Top boosted row (P12): boosts never affect trending or Pulse (§1.6). */
export interface BoostedToken { token: TokenWithStats; boostScore: number }
/** Network-wide totals over the last 24 h (P12 stats row). `traders` counts unique trader addresses. */
export interface MarketStats { volumeQuote: Dec; trades: number; buys: number; sells: number; traders: number; newTokens: number; graduated: number; updatedAt: UnixMs }

export interface NetworkStatus { chainId: string; height: number; blockTimeMs: number; tps1m: number; validators: number; bondedPct: Dec; indexerLagBlocks: number; paused: { bridge: boolean }; service?: ServiceHealth; blockTime?: UnixMs /* time of the block at `height` (P15: mint timers follow the chain clock) */ }
/** REST `/v1/status` only (not WS): missing env names and connection state of the API (P06). */
export interface ServiceHealth { missingEnv: string[]; db: 'ok' | 'down'; redis: 'ok' | 'down'; rpc: 'ok' | 'down' }

export interface Session { address: Address; name: string | null; x: { handle: string } | null; expiresAt: UnixMs }
/**
 * Terminal settings (P13). `slippageBps` is the bonding-curve tolerance, `slippagePoolBps` the AMM pool
 * tolerance (P13; the API fills it with its default when it was never saved). `pulseFilters` holds the
 * per-column Pulse config (filters and quick-buy preset), at most 4 KB of JSON.
 */
export interface TerminalSettings { presets: { buy: string[]; sell: string[] }; slippageBps: number; slippagePoolBps?: number; pulseFilters: Record<string, unknown>; hotkeys: boolean; sound: boolean }
export interface TrackedWallet { address: Address; label: string; color: string /* hex from the tracker palette, 03 §2 */ }
