/**
 * zod schemas of every DTO of 02 §2 (and the extra response shapes of 02 §3). The API validates
 * responses with them and builds the OpenAPI document from them. `Assert<Equal<…>>` below makes
 * the build fail if a schema and its @degen/types type ever drift apart.
 */
import { z } from 'zod';
import type * as T from '@degen/types';

const amount = z.string().regex(/^\d+$/, 'integer amount in base units');
const dec = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'decimal string');
const unixMs = z.number().int();
const address = z.string();
const nullable = <S extends z.ZodType>(s: S) => s.nullable();

export const AppIdSchema = z.enum([
  'wallet',
  'swap',
  'pump',
  'trade',
  'screener',
  'nft',
  'bridge',
  'names',
  'faucet',
  'quests',
  'bot',
]);
export const WindowSchema = z.enum(['m5', 'h1', 'h6', 'h24']);
export const TimeframeSchema = z.enum(['1s', '15s', '1m', '5m', '15m', '1h', '4h', '1d']);

const byWindow = <S extends z.ZodType>(s: S) => z.object({ m5: s, h1: s, h6: s, h24: s });

export const pageOf = <S extends z.ZodType>(item: S) =>
  z.object({ items: z.array(item), next: z.string().nullable() });

export const TokenSchema = z.object({
  ta: nullable(address),
  denom: z.string(),
  symbol: z.string(),
  name: z.string(),
  decimals: z.number().int(),
  image: nullable(z.string()),
  imageSha256: nullable(z.string()),
  description: nullable(z.string()),
  socials: z.object({
    x: z.string().optional(),
    telegram: z.string().optional(),
    website: z.string().optional(),
  }),
  creator: nullable(address),
  creatorName: nullable(z.string()),
  origin: z.enum(['native', 'launchpad', 'standard', 'bridge', 'ibc']),
  originChain: nullable(z.string()),
  originAddress: nullable(z.string()),
  totalSupply: amount,
  createdAt: unixMs,
  createdHeight: z.number().int(),
  status: z.enum(['curve', 'graduated', 'amm', 'none']),
  hidden: z.boolean(),
  verified: z.boolean(),
  replies: z.number().int().nonnegative().optional(),
  nsfwReports: z.number().int().nonnegative().optional(),
});

export const CurveStateSchema = z.object({
  progressBps: z.number().int(),
  vQuote: amount,
  vToken: amount,
  rQuote: amount,
  rToken: amount,
  complete: z.boolean(),
  graduatedPoolId: nullable(z.number().int()),
  graduatedAt: nullable(unixMs),
  creatorFeesAccrued: amount,
});

export const TokenRiskSchema = z.object({
  creatorPct: dec,
  top10Pct: dec,
  snipers: z.number().int(),
  snipersPct: dec,
  bundlePct: nullable(dec),
  insidersPct: nullable(dec),
  creatorSold: z.boolean(),
});

export const TokenStatsSchema = z.object({
  ta: address,
  priceQuote: dec,
  priceUsdSim: nullable(dec),
  mcapQuote: dec,
  liquidityQuote: dec,
  holders: z.number().int(),
  change: byWindow(dec),
  volumeQuote: byWindow(dec),
  txns: byWindow(z.object({ buys: z.number().int(), sells: z.number().int() })),
  makers: byWindow(z.number().int()),
  volumeBuyQuote: byWindow(dec).optional(),
  buyers: byWindow(z.number().int()).optional(),
  sellers: byWindow(z.number().int()).optional(),
  curve: nullable(CurveStateSchema),
  topPoolId: nullable(z.number().int()),
  risk: TokenRiskSchema,
  athPriceQuote: dec,
  updatedAt: unixMs,
});

export const TokenWithStatsSchema = TokenSchema.extend({ stats: TokenStatsSchema });

export const PoolSchema = z.object({
  id: z.number().int(),
  denom0: z.string(),
  denom1: z.string(),
  reserve0: amount,
  reserve1: amount,
  feeBps: z.number().int(),
  lpDenom: z.string(),
  totalShares: amount,
  source: z.enum(['user', 'graduation']),
  creator: address,
  createdAt: unixMs,
  stats: z.object({
    tvlQuote: dec,
    volumeQuote24h: dec,
    feesQuote24h: dec,
    aprPct: nullable(dec),
  }),
});

export const TradeTagSchema = z.enum(['creator', 'sniper', 'bundler', 'insider', 'tracked']);
export const TradeSchema = z.object({
  id: z.string(),
  height: z.number().int(),
  txHash: z.string(),
  ts: unixMs,
  ta: address,
  venue: z.enum(['curve', 'amm']),
  poolId: nullable(z.number().int()),
  side: z.enum(['buy', 'sell']),
  trader: address,
  traderName: nullable(z.string()),
  tokenAmount: amount,
  quoteAmount: amount,
  priceQuote: dec,
  mcapQuote: dec,
  app: nullable(AppIdSchema),
  tags: z.array(TradeTagSchema),
});

export const CandleSchema = z.object({
  t: unixMs,
  o: dec,
  h: dec,
  l: dec,
  c: dec,
  v: dec,
  n: z.number().int(),
});

export const HolderSchema = z.object({
  address,
  name: nullable(z.string()),
  balance: amount,
  pct: dec,
  tags: z.array(
    z.enum(['creator', 'curve', 'pool', 'burn', 'module', 'sniper', 'bundler', 'insider']),
  ),
});

export const TopTraderSchema = z.object({
  address,
  name: nullable(z.string()),
  boughtQuote: dec,
  soldQuote: dec,
  pnlQuote: dec,
  balance: amount,
  trades: z.number().int(),
});

export const PositionSchema = z.object({
  ta: address,
  symbol: z.string(),
  image: nullable(z.string()),
  decimals: z.number().int(),
  balance: amount,
  avgCostQuote: dec,
  costBasisQuote: dec,
  valueQuote: dec,
  realizedPnlQuote: dec,
  unrealizedPnlQuote: dec,
  boughtQuote: dec,
  soldQuote: dec,
  firstTradeAt: unixMs,
  lastTradeAt: unixMs,
});

export const PortfolioSchema = z.object({
  address,
  name: nullable(z.string()),
  native: amount,
  positions: z.array(PositionSchema),
  totals: z.object({ valueQuote: dec, realizedPnlQuote: dec, unrealizedPnlQuote: dec }),
});

export const ActivityKindSchema = z.enum([
  'send',
  'receive',
  'swap',
  'curve_buy',
  'curve_sell',
  'create_token',
  'graduated',
  'add_liquidity',
  'remove_liquidity',
  'nft_mint',
  'nft_buy',
  'nft_sell',
  'nft_list',
  'nft_offer',
  'name_register',
  'bridge_in',
  'bridge_out',
  'stake',
  'unstake',
  'claim',
  'other',
]);

export const ActivitySchema = z.object({
  id: z.string(),
  height: z.number().int(),
  txHash: z.string(),
  ts: unixMs,
  kind: ActivityKindSchema,
  summary: z.string(),
  amounts: z.array(z.object({ denom: z.string(), amount, dir: z.enum(['in', 'out']) })),
  counterparty: nullable(address),
  app: nullable(AppIdSchema),
  success: z.boolean(),
});

export const MintPhaseSchema = z.object({
  index: z.number().int(),
  name: z.string(),
  start: unixMs,
  end: nullable(unixMs),
  price: amount,
  perWalletLimit: z.number().int(),
  allowlist: z.boolean(),
  minted: z.number().int(),
});

export const NftWindowSchema = z.enum(['h1', 'h24', 'd7']);
export const NftWindowStatsSchema = z.object({
  volume: amount,
  sales: z.number().int(),
  changePct: nullable(dec),
});

export const NftCollectionSchema = z.object({
  address: z.string(),
  name: z.string(),
  symbol: z.string(),
  description: z.string(),
  image: nullable(z.string()),
  creator: address,
  creatorName: nullable(z.string()),
  royaltyBps: z.number().int(),
  maxSupply: z.number().int(),
  minted: z.number().int(),
  transferable: z.boolean(),
  revealed: z.boolean(),
  phases: z.array(MintPhaseSchema),
  activePhase: nullable(z.number().int()),
  stats: z.object({
    floor: nullable(amount),
    volume24h: amount,
    volumeAll: amount,
    owners: z.number().int(),
    listed: z.number().int(),
    sales24h: z.number().int(),
    change24hPct: nullable(dec),
    windows: z
      .object({ h1: NftWindowStatsSchema, h24: NftWindowStatsSchema, d7: NftWindowStatsSchema })
      .optional(),
  }),
  banner: nullable(z.string()).optional(),
  hidden: z.boolean(),
  verified: z.boolean(),
});

export const ListingSchema = z.object({
  id: z.number().int(),
  collection: z.string(),
  nftId: z.string(),
  seller: address,
  price: amount,
  expiresAt: nullable(unixMs),
  createdAt: unixMs,
});

export const OfferSchema = z.object({
  id: z.number().int(),
  kind: z.enum(['item', 'collection']),
  collection: z.string(),
  nftId: nullable(z.string()),
  bidder: address,
  pricePerItem: amount,
  quantity: z.number().int(),
  remaining: z.number().int(),
  expiresAt: nullable(unixMs),
});

export const NftItemSchema = z.object({
  collection: z.string(),
  id: z.string(),
  owner: address,
  ownerName: nullable(z.string()),
  name: z.string(),
  image: nullable(z.string()),
  attributes: z.array(z.object({ trait_type: z.string(), value: z.string(), pct: dec })),
  rarityRank: nullable(z.number().int()),
  listing: nullable(ListingSchema),
  bestOffer: nullable(OfferSchema),
  lastSale: nullable(amount),
});

export const NftActivitySchema = z.object({
  id: z.string(),
  ts: unixMs,
  txHash: z.string(),
  kind: z.enum(['mint', 'list', 'cancel', 'sale', 'offer', 'transfer']),
  collection: z.string(),
  nftId: nullable(z.string()),
  from: nullable(address),
  to: nullable(address),
  price: nullable(amount),
});

export const NftHolderSchema = z.object({
  address,
  name: nullable(z.string()),
  count: z.number().int(),
  pct: dec,
});

export const NftHistoryPointSchema = z.object({
  t: unixMs,
  floor: nullable(amount),
  volume: amount,
  sales: z.number().int(),
});

export const NftAllowlistSchema = z.object({
  root: z.string(),
  uri: z.string(),
  addresses: z.array(address),
});

export const NftCollectionUploadSchema = z.object({
  tmpId: z.string(),
  imageUri: nullable(z.string()),
  baseUri: nullable(z.string()),
  placeholderUri: nullable(z.string()),
  count: z.number().int(),
  allowlists: z.array(z.object({ root: z.string(), uri: z.string(), count: z.number().int() })),
});

export const NftTraitSchema = z.object({
  trait_type: z.string(),
  values: z.array(
    z.object({ value: z.string(), count: z.number().int(), floor: nullable(amount) }),
  ),
});

export const NameRecordSchema = z.object({
  name: z.string(),
  owner: address,
  expiresAt: unixMs,
  inGrace: z.boolean(),
  primaryFor: nullable(address),
  records: z.object({
    avatar: z.string().optional(),
    x: z.string().optional(),
    telegram: z.string().optional(),
    website: z.string().optional(),
    text: z.string().optional(),
  }),
});

export const BlockSummarySchema = z.object({
  height: z.number().int(),
  hash: z.string(),
  time: unixMs,
  proposer: z.string(),
  proposerMoniker: nullable(z.string()),
  txCount: z.number().int(),
  gasUsed: z.number().int(),
});

export const TxSummarySchema = z.object({
  hash: z.string(),
  height: z.number().int(),
  time: unixMs,
  code: z.number().int(),
  codespace: nullable(z.string()),
  signer: address,
  fee: amount,
  gasUsed: z.number().int(),
  gasWanted: z.number().int(),
  memo: z.string(),
  app: nullable(AppIdSchema),
  msgs: z.array(z.object({ typeUrl: z.string(), summary: z.string() })),
});

export const TxDetailSchema = TxSummarySchema.extend({
  events: z.array(z.unknown()),
  rawLog: z.string(),
});
export const BlockDetailSchema = BlockSummarySchema.extend({ txs: z.array(TxSummarySchema) });

export const ValidatorInfoSchema = z.object({
  operator: z.string(),
  moniker: z.string(),
  votingPower: amount,
  commissionBps: z.number().int(),
  uptimePct: dec,
  jailed: z.boolean(),
  status: z.enum(['bonded', 'unbonding', 'unbonded']),
  website: nullable(z.string()),
});

export const SearchResultSchema = z.object({
  kind: z.enum(['token', 'address', 'tx', 'block', 'name', 'collection', 'pool']),
  id: z.string(),
  label: z.string(),
  sub: nullable(z.string()),
  image: nullable(z.string()),
});

export const CommentSchema = z.object({
  id: z.string(),
  ta: address,
  author: address,
  authorName: nullable(z.string()),
  body: z.string(),
  imageUrl: nullable(z.string()),
  parentId: nullable(z.string()),
  likes: z.number().int(),
  likedByMe: z.boolean(),
  createdAt: unixMs,
});

export const ProfileSchema = z.object({
  address,
  name: nullable(z.string()),
  displayName: nullable(z.string()),
  bio: nullable(z.string()),
  avatar: nullable(z.string()),
  x: nullable(z.object({ handle: z.string(), linkedAt: unixMs })),
  createdTokens: z.number().int(),
  joinedAt: unixMs,
});

export const TokenProfileSchema = z.object({
  ta: address,
  banner: nullable(z.string()),
  links: z.array(z.object({ label: z.string(), url: z.string() })),
  updatedAt: unixMs,
  boostScore: z.number(),
});

export const BoostedTokenSchema = z.object({
  token: TokenWithStatsSchema,
  boostScore: z.number(),
});

export const MarketStatsSchema = z.object({
  volumeQuote: dec,
  trades: z.number().int(),
  buys: z.number().int(),
  sells: z.number().int(),
  traders: z.number().int(),
  newTokens: z.number().int(),
  graduated: z.number().int(),
  updatedAt: unixMs,
});

export const ServiceHealthSchema = z.object({
  missingEnv: z.array(z.string()),
  db: z.enum(['ok', 'down']),
  redis: z.enum(['ok', 'down']),
  rpc: z.enum(['ok', 'down']),
});

export const NetworkStatusSchema = z.object({
  chainId: z.string(),
  height: z.number().int(),
  blockTimeMs: z.number().int(),
  tps1m: z.number(),
  validators: z.number().int(),
  bondedPct: dec,
  indexerLagBlocks: z.number().int(),
  paused: z.object({ bridge: z.boolean() }),
  service: ServiceHealthSchema.optional(),
  blockTime: unixMs.optional(),
});

export const SessionSchema = z.object({
  address,
  name: nullable(z.string()),
  x: nullable(z.object({ handle: z.string() })),
  expiresAt: unixMs,
});

export const TerminalSettingsSchema = z.object({
  presets: z.object({ buy: z.array(z.string()), sell: z.array(z.string()) }),
  slippageBps: z.number().int(),
  slippagePoolBps: z.number().int().optional(),
  pulseFilters: z.record(z.string(), z.unknown()),
  hotkeys: z.boolean(),
  sound: z.boolean(),
});

export const TrackedWalletSchema = z.object({ address, label: z.string(), color: z.string() });

export const ErrorSchema = z.object({
  error: z.object({
    code: z.enum([
      'BAD_REQUEST',
      'NOT_FOUND',
      'UNAUTHORIZED',
      'FORBIDDEN',
      'RATE_LIMITED',
      'CONFLICT',
      'INTERNAL',
    ]),
    message: z.string(),
  }),
});

export const MediaUploadSchema = z.object({
  sha256: z.string(),
  url: z.string(),
  width: z.number().int(),
  height: z.number().int(),
});

// ------------------------------------------------------------------ compile-time drift check

type Equal<A, B> =
  (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;
/** Mutual assignability (for intersections such as `Token & { stats }`). */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export type SchemaDriftCheck = [
  Assert<Equal<z.infer<typeof TokenSchema>, T.Token>>,
  Assert<Equal<z.infer<typeof CurveStateSchema>, T.CurveState>>,
  Assert<Equal<z.infer<typeof TokenRiskSchema>, T.TokenRisk>>,
  Assert<Equal<z.infer<typeof TokenStatsSchema>, T.TokenStats>>,
  Assert<Same<z.infer<typeof TokenWithStatsSchema>, T.TokenWithStats>>,
  Assert<Equal<z.infer<typeof PoolSchema>, T.Pool>>,
  Assert<Equal<z.infer<typeof TradeSchema>, T.Trade>>,
  Assert<Equal<z.infer<typeof CandleSchema>, T.Candle>>,
  Assert<Equal<z.infer<typeof HolderSchema>, T.Holder>>,
  Assert<Equal<z.infer<typeof TopTraderSchema>, T.TopTrader>>,
  Assert<Equal<z.infer<typeof PositionSchema>, T.Position>>,
  Assert<Equal<z.infer<typeof PortfolioSchema>, T.Portfolio>>,
  Assert<Equal<z.infer<typeof ActivitySchema>, T.Activity>>,
  Assert<Equal<z.infer<typeof MintPhaseSchema>, T.MintPhase>>,
  Assert<Equal<z.infer<typeof NftCollectionSchema>, T.NftCollection>>,
  Assert<Equal<z.infer<typeof NftItemSchema>, T.NftItem>>,
  Assert<Equal<z.infer<typeof ListingSchema>, T.Listing>>,
  Assert<Equal<z.infer<typeof OfferSchema>, T.Offer>>,
  Assert<Equal<z.infer<typeof NftActivitySchema>, T.NftActivity>>,
  Assert<Equal<z.infer<typeof NftWindowSchema>, T.NftWindow>>,
  Assert<Equal<z.infer<typeof NftWindowStatsSchema>, T.NftWindowStats>>,
  Assert<Equal<z.infer<typeof NftHolderSchema>, T.NftHolder>>,
  Assert<Equal<z.infer<typeof NftHistoryPointSchema>, T.NftHistoryPoint>>,
  Assert<Equal<z.infer<typeof NftAllowlistSchema>, T.NftAllowlist>>,
  Assert<Equal<z.infer<typeof NftCollectionUploadSchema>, T.NftCollectionUpload>>,
  Assert<Equal<z.infer<typeof NameRecordSchema>, T.NameRecord>>,
  Assert<Equal<z.infer<typeof BlockSummarySchema>, T.BlockSummary>>,
  Assert<Equal<z.infer<typeof TxSummarySchema>, T.TxSummary>>,
  Assert<Equal<z.infer<typeof ValidatorInfoSchema>, T.ValidatorInfo>>,
  Assert<Equal<z.infer<typeof SearchResultSchema>, T.SearchResult>>,
  Assert<Equal<z.infer<typeof CommentSchema>, T.Comment>>,
  Assert<Equal<z.infer<typeof ProfileSchema>, T.Profile>>,
  Assert<Equal<z.infer<typeof TokenProfileSchema>, T.TokenProfile>>,
  Assert<Same<z.infer<typeof BoostedTokenSchema>, T.BoostedToken>>,
  Assert<Equal<z.infer<typeof MarketStatsSchema>, T.MarketStats>>,
  Assert<Equal<z.infer<typeof NetworkStatusSchema>, T.NetworkStatus>>,
  Assert<Equal<z.infer<typeof SessionSchema>, T.Session>>,
  Assert<Equal<z.infer<typeof TerminalSettingsSchema>, T.TerminalSettings>>,
  Assert<Equal<z.infer<typeof TrackedWalletSchema>, T.TrackedWallet>>,
  Assert<Equal<z.infer<typeof ActivityKindSchema>, T.ActivityKind>>,
  Assert<Equal<z.infer<typeof AppIdSchema>, T.AppId>>,
];
