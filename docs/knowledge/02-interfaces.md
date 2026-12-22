# 02 · Interfaces between blocks: DTO, API, WS, wallet provider, links

> This is the only place where the contracts between blocks are described. The TS types from §2–§4 live verbatim in `packages/types` (created by P00).
> Changed a contract → update this file, record the change in §13, bump the minor version of `@degen/types` and list the affected blocks.

---

## §1. Conventions

**§1.1 Amounts.** Always a string with an integer in base units (`"1500000"` = 1.5 DEGEN). Decimals come from the token registry. Float is forbidden.

**§1.2 Prices and derived values.** These are decimal strings: up to 18 digits, no exponent. `priceQuote` is how many DEGEN **1 whole token** costs. All "quote" values (mcap, volume, liquidity, pnl) are expressed in whole DEGEN as decimal strings.

**§1.3 Time.** Unix time in milliseconds (`number`); block height is a `number`.

**§1.4 Pagination.** Cursor-based: `?cursor=<opaque>&limit=<1..200>`, the response is `Page<T>`.

**§1.5 API errors.** An HTTP code plus the body `{"error":{"code":"RATE_LIMITED","message":"…"}}`. Codes: `BAD_REQUEST`, `NOT_FOUND`, `UNAUTHORIZED`, `FORBIDDEN`, `RATE_LIMITED`, `CONFLICT`, `INTERNAL`.

**§1.6 App tag in the memo.** Every transaction from our apps carries the memo `degen:app=<id>;v=1`. If a user memo is needed, it is appended after ` | `. Allowed `id`s: `wallet`, `swap`, `pump`, `trade`, `screener`, `nft`, `bridge`, `names`, `faucet`, `quests`, `bot`. After `v=1` extra `;key=value` pairs are allowed: `boost=<ta>` (P12), `ref=<code>` (P18). The indexer stores `app` and these pairs in trades and activity.

**Boost (P12, testnet mechanic).** A boost is a `MsgFundCommunityPool` (x/distribution) in a transaction with memo `degen:app=screener;v=1;boost=<ta>`. `MsgSend` to the treasury does not work: module accounts block incoming transfers. The indexer counts the DEGEN amount by which the sender's balance dropped in that message, if `<ta>` is an existing token (table `token_boosts`). `TokenProfile.boostScore` is the sum of boosts in whole DEGEN, each payment decaying linearly to 0 over 24 h (`config.boost.decayHours`). Boosts older than 30 days are ignored. Boosts do not affect trending or Pulse.

**§1.7 Versions.** All paths start with `/v1`. A breaking change gets a new `/v2` prefix, and `/v1` lives on for another 30 days.

**§1.8 HTTP.**
- CORS: allowlist `https://*.{DOMAIN}`, `https://{DOMAIN}` and `ALLOWED_ORIGINS`; localhost only where people develop: any port on `local`, the app ports from 00 §6 on `devnet`, never on testnet or mainnet.
- Public GETs: `cache-control: public, max-age=1..10`.
- Authorized responses: `no-store`.

---

## §2. DTO (`packages/types/src/api.ts`)

```ts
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
```

---

## §3. REST API (`https://api.{DOMAIN}/v1`)

| Method and path | Response | Note |
|---|---|---|
| `GET /status` | `NetworkStatus` | |
| `GET /search?q=` | `SearchResult[]` | TA, symbol, name, address, an emoji address (§8.1, read as its `maw1…`), `x.degen`, tx hash, height, collection, pool |
| `GET /tokens?sort=trending\|new\|mcap\|volume24h\|change5m\|change1h\|change6h\|change24h&window=m5\|h1\|h6\|h24&order=desc\|asc&status=curve\|graduated\|all&cursor&limit` | `Page<TokenWithStats>` | `hidden` are excluded by default; `&includeHidden=1` is for moderators only. `window` picks the trending window of `sort=trending` (default `h1`); `order=asc` walks the list from the bottom (losers for `change*`), default `desc` |
| `GET /tokens/:ta` | `TokenWithStats` | |
| `GET /tokens/:ta/trades?cursor&limit&trader&minQuote&side` | `Page<Trade>` | |
| `GET /tokens/:ta/candles?tf&from&to` | `Candle[]` | up to 1500 candles; `1s` and `15s` only for the last 30 min |
| `GET /tokens/:ta/holders?limit=100` | `Holder[]` | |
| `GET /tokens/:ta/top-traders?limit=50` | `TopTrader[]` | |
| `GET /tokens/:ta/pools` | `Pool[]` | |
| `GET /tokens/:ta/profile` | `TokenProfile \| null` | |
| `PUT /tokens/:ta/profile` | `TokenProfile` | auth; only `creator` or `metadata_admin` |
| `GET /pulse?col=new\|stretch\|migrated&minMcap&maxMcap&minHolders&maxCreatorPct&hasSocials&q` | `TokenWithStats[]` | up to 100 items |
| `GET /trending?window=m5\|h1\|h6\|h24&limit` | `TokenWithStats[]` | |
| `GET /boosts?limit` | `BoostedToken[]` | tokens with `boostScore > 0`, highest first, up to 50 (default 10), hidden excluded (P12). Boosts never change `/trending`, `sort=trending` or Pulse |
| `GET /stats/market` | `MarketStats` | network totals over the last 24 h: volume, trades, unique traders, new tokens, graduations (P12); cached for 10 s |
| `GET /pools?sort=tvl\|volume24h\|new&cursor` | `Page<Pool>` | |
| `GET /pools/:id`, `GET /pools/:id/candles?tf` | `Pool`, `Candle[]` | |
| `GET /wallets/:addr/portfolio` | `Portfolio` | |
| `GET /wallets/:addr/activity?cursor&kind` | `Page<Activity>` | `kind` is one `ActivityKind` or a comma-separated list (`bridge_in,bridge_out`), at most 200 characters; an unknown kind → 400 |
| `GET /wallets/:addr/trades?cursor&ta` | `Page<Trade>` | |
| `GET /wallets/:addr/created` | `TokenWithStats[]` | |
| `GET /wallets/:addr/nfts?cursor&collection&listed` | `Page<NftItem>` | `listed=1` keeps only the address's own active listings (the NFT sits in escrow, P15) |
| `GET /wallets/:addr/nft-activity?cursor` | `Page<NftActivity>` | NFT activity where the address sent or received (P15 profile), newest first |
| `GET /wallets/:addr/nft-offers?side=made\|received` | `Offer[]` | active, unexpired, highest first, up to 200 (P15). `made`: the address's offers. `received`: item offers on NFTs it holds (listed ones included) and collection offers on collections where it holds an NFT, its own offers excluded |
| `GET /wallets/:addr/meta` | `{firstSeen: UnixMs \| null, firstFunder: Address \| null, txCount}` | public on-chain facts of §12.1 meta (Scan "Funded by"); no X data, no volume |
| `GET /nft/collections?sort=volume24h\|floor\|new\|trending&window=h1\|h24\|d7&creator&verified&cursor` | `Page<NftCollection>` | `window` picks the trending window of `sort=trending` (default `h24`, P15); `creator=<addr>` lists one creator's collections; `verified=1` only curated ones. Every collection carries `stats.windows` |
| `GET /nft/collections/:addr` | `NftCollection` | |
| `GET /nft/collections/:addr/items?listed&sort=price_asc\|price_desc\|rarity\|id\|recent&traits=<json>&cursor` | `Page<NftItem>` | |
| `GET /nft/collections/:addr/traits` | `Array<{trait_type; values: Array<{value; count; floor: Amount\|null}>}>` | |
| `GET /nft/collections/:addr/activity?cursor&kind&nft` | `Page<NftActivity>` | `nft`: one item's history (P15) |
| `GET /nft/collections/:addr/offers` | `Offer[]` | |
| `GET /nft/collections/:addr/holders?limit` | `NftHolder[]` | most NFTs first, up to 100 (default 20); escrowed NFTs count for the seller (P15) |
| `GET /nft/collections/:addr/history?tf=1h\|1d` | `NftHistoryPoint[]` | `1h`: the last 7 days (168 points), `1d`: the last 90 days; oldest first (P15) |
| `GET /nft/items/:addr/:id` | `NftItem` | |
| `GET /nft/drops?state=live\|upcoming\|ended` | `NftCollection[]` | |
| `GET /nft/allowlists/:root` | `NftAllowlist` | `root` is 64 hex chars; 404 unless it was published through `POST /media/collection` (P15) |
| `GET /names/:name`, `GET /names/reverse/:addr`, `GET /names/owner/:addr` | `NameRecord`, `NameRecord \| null`, `NameRecord[]` | |
| `GET /blocks?cursor`, `GET /blocks/:height` | `Page<BlockSummary>`, `BlockSummary & {txs: TxSummary[]}` | |
| `GET /txs/:hash`, `GET /txs?address&cursor` | `TxSummary & {events, rawLog}`, `Page<TxSummary>` | |
| `GET /validators` | `ValidatorInfo[]` | |
| `GET /comments?ta&author&cursor` / `POST /comments` / `POST /comments/:id/like` / `DELETE /comments/:id` | `Page<Comment>` / `Comment` | newest first; `ta` or `author` is required (`author` lists one address's comments across tokens, P11); auth for writes; rate limits |
| `GET /profiles/:addr` / `PUT /profiles/me` | `Profile` | auth |
| `GET/PUT /me/watchlist` | `TokenAddress[]` | auth |
| `GET/PUT /me/settings/terminal` | `TerminalSettings` | auth; defaults when never saved: buy presets `10/50/100/500` DEGEN, sell `25/50/100` %, `slippageBps` 1000 (curve), `slippagePoolBps` 300 (pool), hotkeys off, sound off (P13). `PUT` answers what `GET` will return (defaults filled in) |
| `GET/PUT /me/tracked-wallets` | `TrackedWallet[]` | auth |
| `POST /media` | `{sha256, url, width, height}` | auth, §7 |
| `POST /media/collection` | `NftCollectionUpload` | auth, §7 (P15) |
| `PUT /nft/collections/:addr/profile` | `{banner: string \| null}` | auth; only the collection creator; body `{banner}` = an upload of this API (`POST /media`, `kind=banner`) or null (P15) |
| `POST /reports` | `{ok:true}` | auth, §11 |
| `POST /auth/nonce`, `POST /auth/verify`, `GET /auth/me`, `POST /auth/logout` | §6 | |
| `GET /auth/x/start`, `GET /auth/x/callback` | redirect | linking X to the session, §6 |
| `POST /admin/hide`, `POST /admin/unhide` | `{ok:true, changed}` | moderators, §11; body `{kind, id, reason?}` |
| `POST /admin/verify` | `{ok:true, changed}` | moderators; `{kind: 'token'\|'collection', id, verified}` |
| `DELETE /admin/comments/:id` | 204 | moderators |
| `GET /admin/reports?status=open\|resolved\|all&cursor&limit` | `Page<{id, reporter, kind, targetId, reason, note, status, createdAt}>` | moderators |
| `POST /admin/reports/:id/resolve` | `{ok:true, changed}` | moderators; body `{note?}` |
| `GET /admin/log?cursor&limit` | `Page<{id, moderator, action, kind, targetId, reason, createdAt}>` | moderators, action log |
| `GET /openapi.json` | OpenAPI 3.1 | schema of every public endpoint (P06) |

Outside `/v1`: `GET /healthz` (200 or 503: `{missingEnv, db, redis, rpc, indexerHeight, indexerLagBlocks}`, variable names only) and, on localnet without S3, `GET /media/{sha256}.webp` (§7). Service metrics are served on a separate port (§12.2).

Public rate limits: 60 rps per IP in a burst and 600 per minute (env `RATE_LIMIT_PER_SECOND`, `RATE_LIMIT_PER_MINUTE`). Over the limit the server answers 429 `RATE_LIMITED` with a `retry-after` header. Writes are also limited per session address: comments 60 per hour, likes 120 per minute, profile 10 per minute, reports 20 per hour, media 30 per hour. Sign-in (`/auth/nonce`, `/auth/verify`) is limited to 30 requests per minute per IP. `/internal/*` and `/healthz` are not under the public limit. A feature without its env (§6, §7, §11, §12.1) answers 503 and names the missing variables. API keys for bots come later (backlog).

### §3.1 Faucet API (`https://faucet.{DOMAIN}/api`, P09)

The faucet service (`services/faucet`, port 8090) is served on the faucet app's own origin under `/api` (Netlify proxies `faucet.{DOMAIN}/api/*` to the service), so the session cookie `degen_session` (`Domain=.{DOMAIN}`, §6) reaches it. Apps call it only through SDK `DegenFaucet` (`@degen/sdk/faucet`).

| Method and path | Response | Note |
|---|---|---|
| `POST /claim` | 202 `FaucetClaim` | body `{address, turnstileToken}`; needs a session of `address`, a linked X account, the captcha and free limits. The amount is decided by the server |
| `GET /claim/:id` | `FaucetClaim` | 404 `NOT_FOUND` for an unknown id |
| `GET /status` | `FaucetStatus` | public |
| `GET /me` | `FaucetEligibility` | what a claim of the current session would get, and why not |

Outside `/api`: `GET /healthz` (200 or 503: `{missingEnv, db, rpc, sender}`, variable names only). Metrics: §12.2.

**Rules.**
- **Who may claim:** a session (§6) whose address equals `address`; with `FAUCET_REQUIRE_X` (default on) a linked X account at least `FAUCET_MIN_X_AGE_DAYS` old (30); the Cloudflare Turnstile token. The X data comes from `GET /internal/address/:addr/meta` (§12.1).
- **Limits:** one claim per X account and one per address per `FAUCET_COOLDOWN_H` hours (24, rolling), at most `FAUCET_IP_PER_DAY` claims per IP per 24 h (3) and `FAUCET_GLOBAL_PER_HOUR` claims in total per hour. All four are taken in one database transaction, so parallel claims of one X account give exactly one success. A claim that finally fails on chain gives the X and address slots back.
- **Amount:** `FAUCET_AMOUNT` (1000 DEGEN), × `FAUCET_BONUS_MULTIPLIER` (2) when the address has a primary name or has signed at least one tx itself (`meta.txCount > 0`).
- **Delivery:** claims queue up and every `FAUCET_BATCH_INTERVAL_MS` (3 s) up to 50 of them go out in one `MsgMultiSend` with memo `degen:app=faucet;v=1` (§1.6). Status: `queued → sent (txHash) → confirmed (height) | failed (error)`. A batch rejected by the chain is retried claim by claim, so one bad recipient cannot sink the others.
- **HTTP:** every response is `cache-control: no-store`. Unsafe requests need a JSON content type and an `Origin` from the §1.8 allowlist (CSRF). Errors use the §1.5 shape plus `reason` and `retryAt`:

| HTTP | `code` | `reason` |
|---|---|---|
| 400 | `BAD_REQUEST` | `BAD_ADDRESS` (not a 20-byte account, a module account or the faucet itself) or `null` (malformed body) |
| 401 | `UNAUTHORIZED` | `NO_SESSION` |
| 403 | `FORBIDDEN` | `SESSION_MISMATCH`, `X_NOT_LINKED`, `X_TOO_NEW`, `CAPTCHA_FAILED`, or `null` (Origin not allowed) |
| 404 | `NOT_FOUND` | `null` |
| 429 | `RATE_LIMITED` | `COOLDOWN`, `IP_LIMIT`, `GLOBAL_LIMIT`; `retryAt` and a `retry-after` header say when |
| 503 | `INTERNAL` | `DRY`, `PAUSED`, `NOT_CONFIGURED` (the message names the missing variables) |

**Localnet only:** `FAUCET_MOCK_X=1` treats every session as linked to an old X account (`mock_<last 6 of the address>`) so the flow can be tested without X; the service refuses to start with it outside `DEGEN_ENV=local`. Without `TURNSTILE_SECRET` the captcha is off on localnet and claims answer 503 `NOT_CONFIGURED` elsewhere.

**TS types** (`packages/types/src/faucet.ts`, verbatim):
```ts
import type { Address, Amount, UnixMs } from './api';

export type FaucetClaimStatus = 'queued' | 'sent' | 'confirmed' | 'failed';

/** Why a claim is refused: `reason` of an error body, also listed by `GET /me`. */
export type FaucetDenyReason =
  | 'NO_SESSION' | 'SESSION_MISMATCH' | 'X_NOT_LINKED' | 'X_TOO_NEW'
  | 'COOLDOWN' | 'IP_LIMIT' | 'GLOBAL_LIMIT' | 'CAPTCHA_FAILED' | 'BAD_ADDRESS'
  | 'DRY' | 'PAUSED' | 'NOT_CONFIGURED';

export interface FaucetClaim {
  id: string;                          // opaque
  address: Address;
  amount: Amount;                      // udegen, decided by the server (bonus included)
  bonus: boolean;
  status: FaucetClaimStatus;
  txHash: string | null;               // set from `sent`
  height: number | null;               // set on `confirmed`
  error: string | null;                // set on `failed`: human-readable English
  createdAt: UnixMs; updatedAt: UnixMs;
}

export interface FaucetStatus {
  enabled: boolean;                    // false when paused, dry or not configured
  paused: boolean; dry: boolean;
  faucetAddress: Address | null;
  balance: Amount;                     // rounded down to whole DEGEN, in base units
  amount: Amount;                      // base payout, udegen
  bonusMultiplier: number;
  queue: number;                       // claims waiting for the next batch
  cooldownHours: number; minXAgeDays: number; requireX: boolean;
  ipPerDay: number; globalPerHour: number; globalRemaining: number;
  turnstileSiteKey: string | null;     // null: no captcha (localnet only)
  mockX: boolean;                      // localnet test flag: X linking is simulated
}

export interface FaucetEligibility {
  address: Address | null;             // session address; null when signed out
  x: { handle: string; createdAt: UnixMs | null; ageOk: boolean } | null;
  amount: Amount;                      // what a claim would pay now
  bonus: boolean;
  nextClaimAt: UnixMs | null;          // end of the cooldown of this address or X account
  reasons: FaucetDenyReason[];         // empty: a claim would pass (captcha aside)
  lastClaim: FaucetClaim | null;
}

export interface FaucetErrorBody {
  error: { code: string; reason: FaucetDenyReason | null; message: string; retryAt: UnixMs | null };
}
```

---

### §3.2 Quests API (`https://quests.{DOMAIN}/api`, P17)

The campaign backend is a set of Netlify Functions of the quests app (`apps/quests/netlify`) on the app's own origin under `/api`, so the session cookie `degen_session` (§6) reaches it. Its database is Supabase Postgres, reached only by the functions (RLS on, no policies, no grants to `anon`/`authenticated`). Apps call it only through SDK `DegenQuests` (`@degen/sdk/quests`).

| Method and path | Response | Note |
|---|---|---|
| `GET /state` | `QuestsState` | public; with a session it carries the caller's progress (`me`, quest states) |
| `POST /profile` | `QuestsMe` | body `{ref?}`; joins the campaign: needs a session and a linked X account. Creates the profile, binds `ref` (a referral code, §8 `links.quests(code)`) only when the profile is created, and credits the "Link X" quest. Repeating it changes nothing |
| `POST /quests/:id/open` | `QuestView` | GO of a `timer` quest: starts the server timer (`readyAt = openedAt + minWaitSec`); the first open counts |
| `POST /quests/:id/verify` | `QuestVerifyResult` | body `{url?}` (`link` quests); runs the server check and credits once (`outcome`: `credited`, `already`, `progress`) |
| `POST /daily` | `DailyResult` | the daily check-in, once per UTC day |
| `GET /leaderboard?limit` | `Leaderboard` | public; `limit` 1…500, default 100 |
| `GET /referrals` | `Referrals` | the caller's code, link, rules and invitees |
| `GET /badges` | `BadgeView[]` | public; with a session: criteria progress and the claim |
| `POST /badges/:id/claim` | `BadgeView` | mints the soulbound badge to the session address (idempotent) |
| `GET /badges/:id/image.svg`, `/meta.json`, `/:n.json` | SVG, NFT metadata | public, cached 5 min; the collection's `image_uri`, `placeholder_uri` and `base_uri + id + ".json"` (01 §10) |
| `GET /health` | `{ok, missingEnv}` | 200 or 503, variable names only |

**Rules.**
- **Who:** the caller is the session address (§6), signed-out sessions excluded (`POST /internal/session/revoked`, §12.1); there is no `address` in any body. X data (id, handle, account age, followers) comes from `GET /internal/address/:addr/meta` (§12.1), so one X account joins with one address (`X_TAKEN`).
- **Checks are server-side.** `onchain` quests call `GET /internal/quests/check` (§12.1) with the quest's params plus `since` (season start, or the last completion of a repeatable quest) and the season's `minTrade` floor for `swap_volume`, `swap_count` and `curve_buy_count`. `meta` quests use the address meta (`x_linked`, `faucet_funded`: the first funder is a faucet address). `timer` quests (follow, repost, join a channel) credit only after `minWaitSec` since the server-side open. `link` quests take the URL of the caller's post: an `https` x.com/twitter.com status link whose handle is the linked X account; one post proves one completion. `invite` is credited by referral qualification, `daily` by `POST /daily`.
- **Points:** a ledger with idempotency keys (`quest:<addr>:<quest>[:<n>]`, `daily:<addr>:<date>`, `ref:<referred>`), so a retried or parallel request never credits twice. Points are integers. The daily reward is `floor(reward × min(10 + streak − 1, maxMult10) / 10)`, `maxMult10` = 20 (×2 at an 11-day streak); a missed UTC day resets the streak. Leaderboard ties go to whoever reached the score first.
- **Referrals:** an invitee qualifies when their X account is at least `minXAgeDays` old (30) with `minFollowers` (10) and they completed `required` (5) on-chain quests; the inviter gets `reward` once per invitee. Self-referral is impossible (the code is bound to another address at join).
- **Anti-sybil:** an address whose first funder funded more than `sybil_max_funded` addresses (faucet addresses and an allowlist excepted) is held: its on-chain quests answer `REVIEW`, its card state is `review`, and it is off the leaderboard until an operator clears it (`pnpm --filter @degen/quests admin review <addr> ok|banned`). Rate limits per address and per IP hash are kept in the database.
- **Badges:** each badge is an x/nftlaunch collection with `transferable=false`, `admin_mint=true` and no mint phases, created by the badge minter key (`BADGE_MINTER_MNEMONIC`, gas only). A claim checks the criteria, writes one `badge_claims` row per address and badge and mints with `MsgAdminMint` (memo `degen:app=quests;v=1`) in batches of up to 100 recipients. Status: `queued → sending (txHash) → minted | failed`; a failed claim can be claimed again. A scheduled function finishes queued claims every minute.
- **HTTP:** every response except the badge art is `cache-control: no-store`. Unsafe requests need a JSON content type and an `Origin` from the §1.8 allowlist (CSRF). Errors use the §1.5 shape plus `reason` and `retryAt`:

| HTTP | `code` | `reason` |
|---|---|---|
| 400 | `BAD_REQUEST` | `BAD_LINK` (not a status link of x.com) or `null` (malformed body) |
| 401 | `UNAUTHORIZED` | `NO_SESSION` |
| 403 | `FORBIDDEN` | `X_NOT_LINKED`, `HANDLE_MISMATCH`, `REVIEW`, `NOT_ELIGIBLE`, or `null` (Origin not allowed) |
| 404 | `NOT_FOUND` | `null` |
| 409 | `CONFLICT` | `NO_PROFILE`, `X_TAKEN`, `NO_SEASON`, `INACTIVE`, `NOT_OPENED`, `WAIT`, `COOLDOWN`, `LINK_USED`; `retryAt` for `WAIT` and `COOLDOWN` |
| 415 | `BAD_REQUEST` | `null` (not a JSON body) |
| 429 | `RATE_LIMITED` | `RATE_LIMITED`; `retryAt` and a `retry-after` header |
| 502 | `INTERNAL` | `null` (the indexer API did not answer) |
| 503 | `INTERNAL` | `NOT_CONFIGURED` (the message names the missing variables) |

**TS types** (`packages/types/src/quests.ts`, verbatim):
```ts
import type { Address, UnixMs } from './api';

export type QuestVerification = 'onchain' | 'meta' | 'timer' | 'link' | 'invite' | 'daily';

/**
 * todo: nothing started · open: timer running or claimable (`readyAt`) · progress: last check x/y ·
 * review: held for manual anti-sybil review · cooldown: repeatable, next run at `readyAt` · done.
 */
export type QuestState = 'todo' | 'open' | 'progress' | 'review' | 'cooldown' | 'done';

export interface QuestSeason {
  id: string; name: string;
  startsAt: UnixMs; endsAt: UnixMs;
  active: boolean;                     // active and now within [startsAt, endsAt)
}

export interface QuestView {
  id: string;
  group: string;                       // display group: Onboarding, Pump, Swap…
  kind: string;                        // indexer quest type (02 §12.1), x_linked, faucet_funded, social, invite, daily
  title: string; description: string;
  app: string;                         // AppId-like tag of the app the action opens, '' for none
  action: string | null;               // https URL (canonical app link with ?ref=quests, X intent) or an in-app path
  reward: number;                      // points (daily: the base before the streak multiplier)
  verification: QuestVerification;
  repeatable: boolean;
  minWaitSec: number;                  // timer quests: wait between open and claim
  state: QuestState;
  count: number;                       // completions (invite: qualified invitees)
  readyAt: UnixMs | null;              // open: claim allowed from; cooldown: next run; daily done: next check-in
  progress: number | null; target: number | null;   // last on-chain check
}

export interface QuestsMe {
  address: Address;
  xHandle: string | null;
  refCode: string;
  refLink: string;                     // links.quests(refCode), 02 §8
  referrer: Address | null;
  points: number;                      // active season
  rank: number | null;                 // null while held, off the board or without points
  streak: number;                      // current daily streak (0 when the last check-in was before yesterday)
  checkedInToday: boolean;
  held: boolean;                       // anti-sybil: on-chain quests wait for a manual review
}

export interface QuestsState {
  season: QuestSeason | null;
  quests: QuestView[];                 // active quests of the season, sorted; empty without a season
  address: Address | null;             // session address, null when signed out
  me: QuestsMe | null;                 // null when signed out or before POST /profile
  now: UnixMs;                         // server clock, for timers
}

export type QuestOutcome = 'credited' | 'progress' | 'already';

export interface QuestVerifyResult {
  outcome: QuestOutcome;
  credited: number;                    // points added by this call (0 unless credited)
  quest: QuestView;
  me: QuestsMe;
}

export interface DailyResult {
  outcome: 'credited' | 'already';
  credited: number;
  streak: number;
  me: QuestsMe;
}

export interface LeaderRow { rank: number; address: Address; xHandle: string | null; points: number }

export interface Leaderboard {
  season: QuestSeason | null;
  rows: LeaderRow[];                   // top `limit` (≤ 500, default 100), ties go to whoever got there first
  me: { rank: number | null; points: number } | null;
}

export interface Invitee {
  address: Address; xHandle: string | null;
  status: 'pending' | 'qualified';
  onchainDone: number;                 // on-chain quests completed (qualifies at `required`)
  joinedAt: UnixMs; qualifiedAt: UnixMs | null;
}

export interface Referrals {
  code: string; link: string;
  required: number;                    // on-chain quests an invitee must complete
  reward: number;                      // points per qualified invitee
  minXAgeDays: number; minFollowers: number;
  invitees: Invitee[];                 // newest first, up to 200
}

export type BadgeClaimStatus = 'queued' | 'sending' | 'minted' | 'failed';

export interface BadgeCriterion { key: string; label: string; have: number; need: number; ok: boolean }

export interface BadgeView {
  id: string; title: string; description: string;
  image: string;                       // https URL of the badge art
  collection: Address | null;          // soulbound x/nftlaunch collection; null until created
  criteria: BadgeCriterion[];
  eligible: boolean;                   // false when signed out
  claim: { status: BadgeClaimStatus; txHash: string | null; error: string | null } | null;
}

/** Why a request is refused: `reason` of an error body. */
export type QuestDenyReason =
  | 'NO_SESSION' | 'NO_PROFILE' | 'X_NOT_LINKED' | 'X_TAKEN' | 'NO_SEASON' | 'INACTIVE'
  | 'NOT_OPENED' | 'WAIT' | 'COOLDOWN' | 'BAD_LINK' | 'HANDLE_MISMATCH' | 'LINK_USED'
  | 'REVIEW' | 'NOT_ELIGIBLE' | 'RATE_LIMITED' | 'NOT_CONFIGURED';

export interface QuestErrorBody {
  error: { code: string; reason: QuestDenyReason | null; message: string; retryAt: UnixMs | null };
}
```

### §3.3 Waitlist API (`https://waitlist.{DOMAIN}/api`, pre-launch site)

The pre-launch site `apps/waitlist` is one Cloudflare Worker: it serves the prerendered pages as static assets and answers `/api/*` itself. It has one public origin, the Worker's `SITE_URL` (`https://waitlist.{DOMAIN}` by default; before launch the apex, `https://{DOMAIN}`): the cookies, the CSRF check and the X callback `{SITE_URL}/api/auth/x/callback` belong to it, and the build prints the same origin in canonical and OG URLs. Its database is Cloudflare D1 (binding `DB`), reached only by the Worker. Identity is the visitor's X account: the Worker runs X OAuth 2.0 with PKCE, reads `users/me` once and revokes the token; it never stores X tokens and never posts for anyone. The session is the HMAC cookie `wl_session` of the site's own origin (30 days, `HttpOnly`, `Secure`, `SameSite=Lax`); it is unrelated to the API session of §6. The token names the entrant's row, their X account id and the entrant's session epoch; it is valid only while all three still match, so signing out (which moves the epoch on) ends every copy of every session of that entrant. Apps call it only through SDK `DegenWaitlist` (`@degen/sdk/waitlist`).

The waitlist is a plain line: sign in with X and you get the next spot. There are no tasks, points, invites or leaderboard. The site draws a share card (the caller's X picture, name, handle and spot) in the browser; the Worker only serves the picture.

| Method and path | Response | Note |
|---|---|---|
| `GET /state` | `WaitlistState` | public; with a session it carries the caller (`me`) |
| `GET /auth/x/start` | 302 | the direct sign-in: a top-level navigation from the site (Fetch Metadata `same-origin` or `none`, mode `navigate`, destination `document`, or no such headers) on `SITE_URL`'s host gets the `wl_x_oauth` cookie and a redirect to the X authorize URL. Anything else (another site, an embed, another host of the Worker), or a Worker with `TURNSTILE_SECRET`, is sent to `/waitlist/#enlist`; paused or not configured → `/waitlist/?x=closed#enlist`; over the start limit → `/waitlist/?x=limited#enlist`. Same start limit as `POST` |
| `POST /auth/x/start` | `WaitlistStartResult` | body `{turnstileToken?}`; sets the signed `wl_x_oauth` cookie (state and PKCE verifier; 10 min) and answers the X authorize URL. `turnstileToken` is required when the Worker has `TURNSTILE_SECRET`; the site uses this form only then |
| `GET /auth/x/callback` | 302 | X redirects here; the Worker creates or refreshes the entrant, sets `wl_session` and redirects to the waitlist page `/waitlist/?x=<WaitlistXResult>#enlist` (`limited` when one IP floods the callback) |
| `POST /auth/logout` | 204 | ends every session of the entrant (the session epoch moves on) and clears `wl_session` |
| `GET /me/avatar` | image bytes | the caller's X profile picture (400×400), fetched by the Worker from `pbs.twimg.com` so the site can draw it on a canvas; `private, max-age=86400`. 404 `NO_AVATAR` when there is none or X no longer serves it |
| `PUT /me/email` | `WaitlistMe` | body `{email}`: an address for the launch-day email, or `null` to remove it |
| `POST /me/delete` | 204 | body `{confirm: true}`: deletes the entrant and clears the session |
| `GET /health` | `{ok, missingEnv}` | 200 or 503, variable names only |

**Rules.**
- **Spot** is the place in line by sign-up order (the entrant's row id): the first sign-in creates the entrant, later ones only refresh the X data (handle, name, picture URL, account age, followers). Nothing moves anyone up; a spot only improves when someone ahead deletes their entry or is held. Accounts an operator holds for review (`status = review`) have no spot and are out of `total`; banned accounts cannot use their session.
- **The picture:** the Worker keeps the `profile_image_url` from `users/me`, upgraded from `_normal` to `_400x400`, only when it is an `https://pbs.twimg.com/profile_images/…` URL. `GET /me/avatar` streams it for the session's own entrant only (no public avatar URLs), refuses anything that is not `image/jpeg`, `image/png`, `image/webp` or `image/gif` or is over 1 MB.
- **HTTP:** every JSON response is `cache-control: no-store`. Unsafe requests need a JSON content type and an `Origin` equal to the site's origin (CSRF). Rate limits per IP hash and per entrant are kept in D1. Errors use the §1.5 shape plus `reason` and `retryAt`:

| HTTP | `code` | `reason` |
|---|---|---|
| 400 | `BAD_REQUEST` | `BAD_EMAIL`, `CAPTCHA` (Turnstile failed, or the token was solved on another hostname than `SITE_URL`'s), or `null` (malformed body) |
| 401 | `UNAUTHORIZED` | `NO_SESSION` |
| 403 | `FORBIDDEN` | `REVIEW`, or `null` (Origin not allowed) |
| 404 | `NOT_FOUND` | `NO_AVATAR`, or `null` (unknown route) |
| 415 | `BAD_REQUEST` | `null` (not a JSON body) |
| 429 | `RATE_LIMITED` | `RATE_LIMITED`; `retryAt` and a `retry-after` header |
| 502 | `INTERNAL` | `null` (X or Turnstile did not answer) |
| 503 | `INTERNAL` | `NOT_CONFIGURED` (the message names the missing variables) or `CLOSED` (sign-ups paused with `WAITLIST_OPEN=0`) |

**TS types** (`packages/types/src/waitlist.ts`, verbatim):

```ts
import type { UnixMs } from './api';

export interface WaitlistMe {
  xHandle: string; xName: string;
  avatar: boolean;                     // an X picture is on file: GET /me/avatar serves it
  email: string | null;
  spot: number | null;                 // place in line from 1, by sign-up order; null while held for review
  status: 'ok' | 'review';
  joinedAt: UnixMs;
}

export interface WaitlistState {
  open: boolean;                       // sign-ups accepted: X keys and the database are configured, WAITLIST_OPEN is not 0
  total: number;                       // people in line, held accounts excluded
  xHandle: string | null;              // the project's X handle from chain.json; null while a placeholder
  turnstileSiteKey: string | null;     // when set, render Turnstile and send its token to /auth/x/start
  me: WaitlistMe | null;
  now: UnixMs;                         // server clock
}

export interface WaitlistStartResult { url: string }   // the X authorize URL; navigate the top window to it

/** `?x=` on the page after the X callback or a direct sign-in start (`limited`: too many tries). */
export type WaitlistXResult = 'linked' | 'denied' | 'expired' | 'failed' | 'closed' | 'limited';

/** Why a request is refused: `reason` of an error body. */
export type WaitlistDenyReason =
  | 'NO_SESSION' | 'CLOSED' | 'CAPTCHA' | 'REVIEW' | 'NO_AVATAR' | 'BAD_EMAIL' | 'RATE_LIMITED'
  | 'NOT_CONFIGURED';

export interface WaitlistErrorBody {
  error: { code: string; reason: WaitlistDenyReason | null; message: string; retryAt: UnixMs | null };
}
```

## §4. WebSocket (`wss://api.{DOMAIN}/v1/ws`)

The hub runs in its own API processes (`API_ROLE=ws`), apart from the REST processes (`API_ROLE=rest`): nginx sends `/v1/ws` to the WS replicas, so the live fan-out never shares an event loop with REST. Clients see one host and notice nothing.

**Protocol:**
```jsonc
// client → server
{ "op": "sub",   "ch": "trades:maw1…" }
{ "op": "unsub", "ch": "trades:maw1…" }
{ "op": "ping" }
// server → client
{ "ch": "trades:maw1…", "seq": 1042, "ts": 1765190000000, "data": { /* DTO */ } }
{ "op": "pong" }
{ "op": "error", "code": "TOO_MANY_SUBS", "message": "…" }
```
- At most 200 subscriptions per connection. The server sends a ping every 20 s; after 45 s of silence the connection is closed.
- `seq` is monotonic within a channel. On a `seq` gap the client makes a REST request for the missing range.
- `tx:{hash}`: if the transaction is already indexed when the subscription arrives, the server immediately sends `{hash, height, code}` from the DB (with the channel's current `seq`), so a confirmation is not lost when the subscription comes after the block.
- Hub protection (P06): at most 50 connections per IP (an upgrade over the limit gets 429), client messages up to 4 KB, a slow client (over 4 MB buffered) is closed with code 1013. An upgrade with an `Origin` outside the allowlist (§1.8) gets 403; a request without `Origin` (bots, services) is allowed.
- The SDK reconnects by itself (exponential backoff up to 10 s) and restores subscriptions.

| Channel | `data` | Rate |
|---|---|---|
| `status` | `NetworkStatus` | every 2 s |
| `blocks` | `BlockSummary` | every block |
| `tokens:new` | `TokenWithStats` | on creation |
| `token:{ta}` | `TokenStats` | at most once per second |
| `trades:{ta}` | `Trade` | every trade |
| `candles:{ta}:{tf}` | `Candle` (current) | on change, at most 4 times per second |
| `pulse:new` / `pulse:stretch` / `pulse:migrated` | `{op:'upsert'\|'remove', item: TokenWithStats}` | in 250 ms batches |
| `wallet:{addr}` | `Activity` | every tx of the address |
| `trades:wallet:{addr}` | `Trade` | for wallet tracking in P13 |
| `pool:{id}` | `Pool` | on change |
| `nft:{collection}` | `NftActivity` | |
| `tx:{hash}` | `{hash, height, code}` | once, when the tx is included (for confirmation in the UI) |

**Protocol TS types** (`packages/types/src/ws.ts`, verbatim):
```ts
import type {
  Activity, Address, BlockSummary, Candle, NetworkStatus, NftActivity, Pool,
  Timeframe, TokenAddress, TokenStats, TokenWithStats, Trade, UnixMs,
} from './api';

export type PulseColumn = 'new' | 'stretch' | 'migrated';

export type WsChannel =
  | 'status' | 'blocks' | 'tokens:new'
  | `token:${TokenAddress}` | `trades:${TokenAddress}` | `candles:${TokenAddress}:${Timeframe}`
  | `pulse:${PulseColumn}`
  | `wallet:${Address}` | `trades:wallet:${Address}`
  | `pool:${number}` | `nft:${string}` | `tx:${string}`;

export interface PulseUpdate { op: 'upsert' | 'remove'; item: TokenWithStats }
export interface TxIncluded { hash: string; height: number; code: number }

/** Payload (`data`) type of a channel. */
export type WsData<C extends string> =
  C extends 'status' ? NetworkStatus :
  C extends 'blocks' ? BlockSummary :
  C extends 'tokens:new' ? TokenWithStats :
  C extends `token:${string}` ? TokenStats :
  C extends `trades:${string}` ? Trade :              // trades:{ta} and trades:wallet:{addr}
  C extends `candles:${string}` ? Candle :
  C extends `pulse:${string}` ? PulseUpdate :
  C extends `wallet:${string}` ? Activity :
  C extends `pool:${string}` ? Pool :
  C extends `nft:${string}` ? NftActivity :
  C extends `tx:${string}` ? TxIncluded :
  never;

export type WsClientMessage =
  | { op: 'sub'; ch: WsChannel }
  | { op: 'unsub'; ch: WsChannel }
  | { op: 'ping' };

export interface WsDataMessage<C extends WsChannel = WsChannel> { ch: C; seq: number; ts: UnixMs; data: WsData<C> }

export type WsServerMessage =
  | WsDataMessage
  | { op: 'pong' }
  | { op: 'error'; code: string; message: string };   // code: 'TOO_MANY_SUBS' | …

export const WS_LIMITS = {
  maxSubscriptions: 200,       // per connection
  serverPingMs: 20_000,        // server → client ping interval
  idleCloseMs: 45_000,         // connection closed after this much silence
  reconnectMaxBackoffMs: 10_000, // SDK exponential backoff cap
} as const;
```

---

## §5. Wallet provider (`window.degen`)

Injected by the Degen Wallet extension (P08). The web wallet implements the same interface through a popup and `postMessage`.

```ts
export interface EncodeObjectJson { typeUrl: string; value: Record<string, unknown> } // proto3 JSON (camelCase)

export interface DegenProvider {
  readonly isDegen: true;
  readonly version: string;
  connect(opts?: { chainId?: string }): Promise<{ address: Address; pubKey: string; name: string | null }>; // pubKey: base64 compressed secp256k1
  disconnect(): Promise<void>;
  getAccount(): Promise<{ address: Address; pubKey: string; name: string | null } | null>;
  signAndBroadcast(req: { msgs: EncodeObjectJson[]; memo?: string; fee?: 'auto' | { amount: Array<{denom: Denom; amount: Amount}>; gas: string } }):
    Promise<{ txHash: string; code: number; height: number | null; rawLog: string | null }>;
  signDirect(req: { signDocBase64: string }): Promise<{ signatureBase64: string; signedBase64: string }>;
  signArbitrary(req: { data: string }): Promise<{ signatureBase64: string; pubKey: string }>; // ADR-036
  on(event: 'accountChanged' | 'disconnect' | 'chainChanged', cb: (payload: unknown) => void): () => void;
}
```
```ts
/** `error.code` of a rejected provider call (P08). */
export const PROVIDER_ERROR_CODES = {
  USER_REJECTED: 4001,      // the user rejected the request
  REQUEST_EXPIRED: 4002,    // nobody answered within 5 minutes
  UNAUTHORIZED: 4100,       // the origin is not connected (no `connect` approval)
  UNSUPPORTED_METHOD: 4200,
  DISCONNECTED: 4900,       // the wallet is not set up, or the web wallet popup was closed
  CHAIN_MISMATCH: 4901,     // `connect({ chainId })` or a sign doc names another chain
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,         // network failure and anything else
} as const;
export type ProviderErrorCode = (typeof PROVIDER_ERROR_CODES)[keyof typeof PROVIDER_ERROR_CODES];
/** Shape of a rejected provider call: an `Error` with a numeric `code`. */
export interface ProviderRpcErrorLike { code: number; message: string }
/** Event payloads: `accountChanged` → the new account, `disconnect` → null, `chainChanged` → `{ chainId }`. */
export type ProviderEventPayload = { address: Address; pubKey: string; name: string | null } | { chainId: string } | null;
```
- **Discovery (inspired by EIP-6963):** the extension dispatches `window.dispatchEvent(new CustomEvent('degen:announceProvider', { detail: { info: { name, icon, rdns: 'xyz.degen.wallet' }, provider } }))` and answers `degen:requestProvider`. `icon` is a `data:image/svg+xml` URL of the wallet insignia. `window.degen` is set too when no other script took it.
- **Permissions:** on `connect` permission is requested for the origin. The list of connected sites can be revoked in settings. Permissions are stored per origin; `connect` of an already connected origin answers without a prompt. Without `connect`, `signAndBroadcast`, `signDirect` and `signArbitrary` reject with `4100`; `getAccount` resolves `null`.
- **Requests:** every signature (and the first `connect`) waits for the user in a queue; a request expires after 5 minutes with `4002`. `connect({ chainId })` with another chain ID than the wallet's network rejects with `4901`.
- **`signAndBroadcast`:** `fee: 'auto'` (the default) is simulate × 1.3 at the gas price of `chain.json`. The memo is broadcast as given (the dApp adds its own `degen:app=…` tag, §1.6). The wallet resolves right after CheckTx: `height: null`, `code` and `rawLog` of CheckTx; inclusion is the caller's job (the SDK adapter waits on `tx:{hash}`).
- **Events** go only to connected origins: `accountChanged` when the user switches accounts, `disconnect` when the site is revoked or the wallet reset, `chainChanged` when the user switches the network.
- The wallet decodes **every** message into a human-readable form through `@degen/sdk/decode`. An unknown typeUrl is shown with a red "Unknown message" warning. Before signing, a tx is simulated and the balance changes of the signer (from the `coin_spent`/`coin_received` events) are shown with the gas and fee. `danger` (an unknown typeUrl, authz `MsgGrant`/`MsgExec`, a transfer to a TA, a message for another signer, a sign-in message whose `Domain` is not the requesting host) needs a confirmation checkbox.
- **Web wallet without the extension (popup provider):** `connectWallet('degen-web')` opens `https://wallet.{DOMAIN}/connect?origin=<dApp origin>` with `window.open` (call it from a click). Protocol over `postMessage`, both sides check the exact origin (`targetOrigin` and `event.origin`) and the window (`event.source`):
  - popup → opener: `{ protocol: 'degen-web-wallet', v: 1, type: 'ready' }` once it can take requests;
  - dApp → popup: `{ protocol, v, type: 'request', id, method, params }` with the methods of `DegenProvider`;
  - popup → dApp: `{ protocol, v, type: 'response', id, result }` or `{ …, error: { code, message } }`, and `{ protocol, v, type: 'event', event, payload }`.

  The popup refuses a page whose `event.origin` differs from `?origin=`. When the popup is closed, pending calls reject with `4900` and the next call reopens it. Permissions are the same per-origin list as in the extension.
- **Fallback:** the SDK adapter `connectWallet('degen' | 'degen-web' | 'keplr' | 'leap' | 'local')` returns a single `Signer`. For Keplr and Leap it calls `experimentalSuggestChain(chainInfo)` with the chain info from 01 §16. The `local` provider is for trading wallets (P13), the bot and tests.

---

## §6. Sign-in without a transaction (ADR-036), sessions, X linking

1. `POST /auth/nonce {address}` returns `{nonce, message}`. The `message` template is strict:
   ```
   Sign in to {brand.name}
   Domain: {host}
   Address: {address}
   Nonce: {nonce}
   Issued: {ISO8601}
   ```
2. The wallet runs `signArbitrary(message)`.
3. `POST /auth/verify {address, pubKey, signatureBase64, nonce}`. The server:
   - checks the ADR-036 amino sign doc;
   - checks that `pubKey` matches the address;
   - checks that the nonce is single-use and lives no longer than 5 minutes.
4. The server sets the cookie `degen_session = base64url(JSON{addr,exp}).HMAC-SHA256(SESSION_SECRET)`:
   - attributes: `Domain=.{DOMAIN}; HttpOnly; Secure; SameSite=Lax; Path=/`;
   - lifetime 30 days;
   - the signature is compared with `timingSafeEqual`.

   **One session for all subdomains.**
5. **CSRF:** every unsafe request requires a JSON content type, and `Origin` must be on the allowlist (§1.8).
6. **X linking:** `GET /auth/x/start?return=<url>` works only with an active session. Implementation: manual OAuth 2.0 + PKCE (S256), scopes `users.read tweet.read`. `return` (or `Referer`) must point to an origin from the §1.8 allowlist, otherwise `SITE_URL` is used. State, verifier and the session address are kept in the signed cookie `degen_x_oauth` (HttpOnly, `Path=/v1/auth/x`, 10 minutes). The callback `GET /auth/x/callback` at `{API_PUBLIC_URL}/v1/auth/x/callback`:
   - checks the state and the session;
   - exchanges the code for a token;
   - reads `users/me`;
   - revokes the token right away (X tokens are never stored);
   - stores `x_user_id`, `handle`, `created_at`, `followers` in the address profile.

   One X account can be linked to one address only. The result comes back as a redirect to `return` with `?x=linked` or `?x=error&reason=state|denied|signin|taken|failed|not_configured`.
7. For the session, terminal uses only `degen_session`. Trading wallet keys are never sent to the server.

---

## §7. Media

- `POST /media` (multipart, field `file`):
  - formats png, jpeg, webp, gif; up to 2 MB (gif up to 4 MB) and 25 megapixels, every frame of an animation counted (checked from the header before decoding); a session is required.
- The server:
  - checks the magic bytes;
  - re-encodes to webp (gif becomes an animated webp);
  - strips EXIF;
  - limits the size to 1024 px on the long side (1500 px for banners);
  - computes the `sha256` of the resulting file.
- The file is stored in R2/S3 as `media/{sha256}.webp` and served from `https://media.{DOMAIN}/{sha256}.webp` (immutable cache, 1 year). The CDN rewrites the path `/{file}` → `/media/{file}` (setup: `services/api/SETUP.md`).
- Limit: 30 uploads per hour per address. The `POST /media` response carries a `url` built from `MEDIA_BASE_URL`. On localnet without S3 files are written to `MEDIA_DIR` and served by the API itself at `GET /media/{sha256}.webp`.
- On chain we write `image_uri = https://media.{DOMAIN}/{sha256}.webp` and `image_sha256`.
- Orphans (uploaded but not seen on chain or in a profile within 24 h) are deleted by a cron job.
- **NFT art (P15).** `POST /media` takes an optional field `kind`: `image` (default), `banner` (1500 px) or `nft`. `nft` is processed like `image` and counts against its own quota of 1,000 uploads per hour per address, so a creator can upload a whole collection; SVG is never accepted (the launchpad rasterizes SVG files in the browser before uploading).
- **`POST /media/collection` (P15)**: JSON, session required, body ≤ 2 MB, 10 per hour per address. Publishes the metadata folder of a collection and its allowlists:
  ```jsonc
  {
    "image": "<url from POST /media>",                    // optional collection avatar → imageUri
    "description": "…",                                   // optional, ≤ 1000 characters, copied into every item
    "items": [{ "name": "Rat #1", "image": "<url from POST /media>",
                "attributes": [{ "trait_type": "Fur", "value": "Mud" }] }],   // 0…1000, item n = index + 1
    "placeholder": { "name": "Unrevealed", "image": "<url from POST /media>" }, // optional
    "allowlists": [{ "addresses": ["maw1…"] }]          // 0…10 lists of 1…10,000 accounts each
  }
  ```
  - At least one of `image`, `items`, `placeholder`, `allowlists`. Every `image` is an upload of this API (`{MEDIA_BASE_URL}/{sha256}.webp`); names, trait types and values are ≤ 64 characters with control, bidi and zero-width characters stripped; ≤ 50 attributes per item, one value per trait type; addresses are 20-byte `maw1…` accounts.
  - The server writes immutable files (a path is never overwritten): `collections/{tmpId}/{n}.json` = `{name, description?, image, attributes}` (`image` rewritten to `{NFT_URI_BASE}/{sha256}.webp`), `collections/{tmpId}/placeholder.json` = `{name, description?, image, attributes: []}`, and `allowlists/{root}.json` = `{root, addresses}` with sorted unique addresses and the 01 §10 root (hex). Storage keys carry the `media/` prefix like images, so the CDN rewrite above serves them at `https://media.{DOMAIN}/collections/…` and `…/allowlists/…`. `tmpId` is 32 random hex characters.
  - Response `NftCollectionUpload`: `imageUri = {NFT_URI_BASE}/{sha256}.webp` (the avatar for `image_uri`, null without `image`), `baseUri = {NFT_URI_BASE}/collections/{tmpId}/` (null without items), `placeholderUri = …/placeholder.json` (null without a placeholder), `allowlists[] = {root, uri: {NFT_URI_BASE}/allowlists/{root}.json, count}`. Images referenced by the folder stop being orphans.
  - `NFT_URI_BASE` is the https base that goes on chain (01 §10 accepts only `https`/`ipfs`): API env `NFT_URI_BASE_URL`, default `MEDIA_BASE_URL`, or `https://media.{DOMAIN}` when that is not https (localnet `MEDIA_DIR`). On localnet the API serves `GET /media/collections/{tmpId}/{file}.json` and `GET /media/allowlists/{root}.json` itself, and the indexer reads `https://media.{DOMAIN}/…` through `METADATA_URL_ALIAS=https://media.{DOMAIN}=http://127.0.0.1:8080/media`.
  - **Allowlist discovery:** a phase's allowlist is found by its on-chain `merkle_root`: `GET /nft/allowlists/:root` (the same list, kept in Postgres) or the file above. The mint UI rebuilds the tree and compares the root with the chain before it builds a proof.
- **Display URLs (P15).** The indexer stores collection images (`image_uri`) the way it stores item images from metadata: `ipfs://` becomes `IPFS_GATEWAY`, anything but `https` becomes null (`http` and private hosts only with `METADATA_ALLOW_PRIVATE_HOSTS` on localnet). Stored URLs stay canonical: `NFT_URI_READ_URL` and `METADATA_URL_ALIAS` only change where the indexer *fetches* a document from (in compose `https://media.{DOMAIN}` is read from `http://api:8080/media`). Apps render only `https` images (plus `http` loopback on localnet), never `data:` or `.svg`; on localnet an app shows `https://media.{DOMAIN}/{key}` from `{local api}/media/{key}`.

---

## §8. Canonical links (SDK `links.*`)

```
hub       https://{DOMAIN}/
wallet    https://wallet.{DOMAIN}/send?to={addr}&denom={denom}&amount={display}
swap      https://swap.{DOMAIN}/?in={denom}&out={denom}&amount={display}     · /pool/{id} · /pools
pump      https://pump.{DOMAIN}/t/{ta}   · /create · /profile/{addr}
trade     https://trade.{DOMAIN}/t/{ta}  · /pulse · /portfolio · /tracker
screener  https://screener.{DOMAIN}/t/{ta} · /new · /gainers · /embed/{ta}
scan      https://scan.{DOMAIN}/tx/{hash} · /address/{addr} · /token/{ta} · /block/{h} · /validators · /name/{name} · /pool/{id}
nft       https://nft.{DOMAIN}/c/{collection} · /c/{collection}/{id} · /drops/{collection} · /u/{addr}
bridge    https://bridge.{DOMAIN}/?from={chain}&to=degen&asset={symbol}&amount={display} · /?from=degen&to={chain}&asset={symbol} · /tx/{trackId} · /history · /status
names     https://names.{DOMAIN}/{name}
faucet    https://faucet.{DOMAIN}/?address={addr}
quests    https://quests.{DOMAIN}/?ref={code}
docs      https://docs.{DOMAIN}/{path}
```
- The `<OpenIn ta=… />` component from `@degen/ui` renders the row "Pump · Terminal · Screener · Swap · Scan". The Pump item is hidden for tokens not from the launchpad, Swap for tokens that are still on the curve.
- Bridge: `from`/`to` are `degen` or a network id of `bridge.json` (§12.4), `asset` a symbol of that network, `amount` an optional display amount; unknown values are dropped and the default form opens. `trackId` is `in.{chain}.{originTx}.{eventIndex}` (a deposit, keyed like x/bridge votes, 01 §12), `out.{outboundId}` (a withdrawal) or `burn.{degenTxHash}` (a withdrawal by its Degen tx, resolved to `out.{id}`).
- Input like `anon.degen` in any address field is resolved through SDK `names.resolve()`. The resulting address is always shown next to it.

### §8.1. Emoji addresses

An emoji address is a second way to write an account address (owner decision 2026-12-20). It is a display and input format only: the chain, txs, the Indexer API, WS, links and the provider keep the bech32 `maw1…` form (01 §2). Apps convert an emoji address to `maw1…` before anything is built or sent.

- **Format, version 1.** The 20 address bytes, each written as one emoji of a fixed 256-emoji alphabet (the position of an emoji is the byte value), then 2 checksum emoji: 22 emoji in all. Checksum = the first 2 bytes of `sha256(utf8("emoji-address/v1/" + hrp) ‖ addressBytes)`, each written with the same alphabet; `hrp` is the account prefix (`maw`), so an emoji address of another network fails the checksum instead of decoding to a wrong address.
- **Alphabet.** `EMOJI_ALPHABET` in `@degen/sdk` and `alphabet` in `packages/config/vectors/emoji-address.json` (§9), identical and in order. Every entry is one code point with default emoji presentation (no VS16, no ZWJ sequence, no skin tone), from Emoji 11.0 or earlier, chosen to look unlike every other entry (no colour variants, clocks, moon phases, flags, faces or hands). Version 1 is frozen: a new alphabet is version 2 with a new checksum tag.
- **Accounts only.** Token Addresses, Collection Addresses and valopers have no emoji form (`toEmojiAddress` throws `IS_TOKEN_ADDRESS` / `WRONG_PREFIX`).
- **Parsing.** Whitespace, line breaks, U+FE0E/U+FE0F, zero-width characters and bidi marks are ignored; every other code point must be in the alphabet. Errors (`AddressError.code`): `NOT_EMOJI_ADDRESS` (a symbol outside the alphabet), `WRONG_LENGTH` (not 22 emoji), `BAD_CHECKSUM` (a typo or another network). Input that carries any `Extended_Pictographic` character is parsed as an emoji address, so a typo reports an address error, never "not a valid name".
- **SDK.** `toEmojiAddress(addr)`, `fromEmojiAddress(input)`, `isEmojiAddress`, `looksLikeEmojiAddress`, `parseAccountInput(input)` (`maw1…` or emoji → canonical `maw1…`, refuses TAs), `shortEmojiAddress(emoji, n = 4)`. `parseRecipient` returns `{ kind: 'emoji', input, address }` for an emoji address.
- **Where it appears.** Every address field that accepts a wallet address also accepts an emoji address (wallet send, names transfer, faucet, scan search, bridge deposit recipient, tracker). Where an emoji address was typed, the resolved `maw1…` address is shown next to it, as for names; the wallet's Send also shows the emoji spelling of a typed `maw1…` address, so either form can be checked against what the payee shared. Wallet Receive, "Your address" after onboarding and the Scan address page show the full emoji form (the wallet as a grid of 11 × 2) with its own copy button; the wallet's balance card, account list, request windows (signing account, connect, sign-in) and every account address in a tx review show the short form (first and last four). QR codes and payment links keep `maw1…`.
- **Rendering.** Emoji glyphs come from the device's system emoji font (03 §6), so the same address looks different on iOS, Android and Windows; the code points are what count.

---

## §9. Shared test vectors (`packages/config/vectors/`)

| File | Generated by | Checked by |
|---|---|---|
| `ta.json`: `{creator, saltHex, ta}`[] | x/token Go test | SDK `ta.derive()` |
| `amm.json`: `{minimumLiquidity, exactIn[], exactOut[], multihop[], liquidity{initial[], add[], remove[]}}`; a swap case is `{name, reserves: [in, out], feeBps, protocolShareBps, amountIn, amountOut, protocolFee, feeAmount, error?}`, a multihop hop has the same fields without `name` and `error`; 94 cases | x/amm Go test (`make -C chain vectors`) | SDK `math.amm` |
| `launchpad.json`: an array of sequences `{name, params, reservedToken, finalQuote, maxDevBuyToken, before, steps[]}`; a step is `{side: buy/sell, amountIn, amountOut, fee, feeProtocol, feeCreator, curveQuote, refund, completes, progressBps, after, graduation?, error?}`, `graduation = {graduationFee, poolQuote, poolToken, lpBurned}`; 36 sequences with trimming of the last buy and graduation | x/launchpad Go test (`make -C chain vectors`) | SDK `math.curve` |
| `merkle.json`: `{addresses, rootHex, proofs: {[address]: hex[]}}`[]: trees of 1, 7 and 1000 addresses, proofs for all addresses of the small trees and for part of the large one; leaves and nodes per 01 §10 | x/nftlaunch Go test | SDK `merkle` and the allowlist builder UI |
| `adr036.json`: `{name, message, privKeyHex, pubKey, address, signBytesHex, signatureBase64}`[]: `pubKey` is base64 of a compressed secp256k1 key, `signBytesHex` is the ADR-036 amino sign doc (`sign/MsgSignData`, empty chain id, fee `{gas: "0", amount: []}`), the signature is 64 bytes r‖s, RFC 6979, low-S; 4 cases (sign-in on localhost and on the testnet domain, a 128-character nonce, arbitrary UTF-8); TEST ONLY keys | SDK generator (`pnpm --filter @degen/sdk vectors:adr036`) | SDK `auth`, API (verification, P06) |
| `bridge.json`: `{domain, evm[], solana[], recipients[], assets[], evmAddresses[]}`; an EVM case is `{name, chainId, bridge, outboundId, token, recipient, amount, encodedHex, digestHex, ethSignedHashHex, signatures[{privKeyHex, signer, signatureHex}]}` (5 cases), a Solana case `{name, programId, outboundId, mint, recipient, amount, messageHex, signatures[{seedHex, signer, signatureHex}]}` (4 cases); `recipients` are Degen deposit recipients the contracts accept or refuse, `assets` the wrapped TAs x/bridge derives, `evmAddresses` strict EIP-55 parsing; TEST ONLY keys | x/bridge Go test (`TestBridgeVectors`, `make -C chain vectors`) | `@degen/bridge-kit` (attester, app), Foundry and Anchor tests |
| `emoji-address.json`: `{version, prefix, checksum, alphabet: string[256], valid[], inputs[], invalid[]}`; a valid case is `{name, address, addressHex, emoji}` (10 cases, incl. all-zero and all-0xff bytes), an input case `{name, input, address}` (spaces, line breaks, VS16), an invalid case `{name, input, error}` with `error` one of `NOT_EMOJI_ADDRESS`, `WRONG_LENGTH`, `BAD_CHECKSUM` (10 cases, incl. the checksum of another network prefix); format of §8.1 | SDK generator (`pnpm --filter @degen/sdk vectors:emoji`) | SDK `emoji` (any other implementation must pass the same file) |

Rule: if the TS math differs from Go by even one unit on any vector, CI is red.

Detailed field formats are in `packages/config/vectors/README.md`. A case with `error` (a module error name, for example `ErrZeroOutput`) must fail with that error and leave the state unchanged. In `launchpad.json` for a buy `amountIn` is `quote_in` including the fee, `amountOut` is tokens, and `curveQuote` is how much quote went into `r_quote`; for a sell `amountIn` is tokens, `amountOut` is the quote paid to the seller, and `curveQuote` is how much left `r_quote`. The SDK runs the "sell no more than the curve has sold" check (01 §8) before the math, like the keeper.

---

## §10. Chain errors → UI texts
SDK `errors.humanize(codespace, code, rawLog)` returns `{title, hint}`. Mandatory mappings:
| Error | Title | Hint |
|---|---|---|
| `launchpad:ErrSlippage` / `amm:ErrSlippage` | Price moved | Increase slippage or retry |
| `launchpad:ErrCurveComplete` | Coin graduated | Trading moved to Swap pool |
| `sdk:insufficient funds` | Not enough DEGEN | Get test DEGEN from the faucet |
| `sdk:account sequence mismatch` | Out of sync | Retrying… (the SDK resends once by itself) |
| `sdk:out of gas` | Gas too low | Retry with higher gas |
| `nftlaunch:ErrNotAllowlisted` | Not on allowlist | — |
| `nftlaunch:ErrWalletLimit` | Mint limit reached | — |
| `nftmarket:ErrListingExpired` | Listing expired | Refresh |
| `bridge:ErrBridgePaused` | Bridge paused | Check status page |
| `bridge:ErrLimitExceeded` | Limit reached | Try a smaller amount or later |
| `bridge:ErrAmountTooSmall` | Amount too small | Check the minimum for this asset |
| `bridge:ErrAssetDisabled` | Asset not bridging | Check status page |
| `bridge:ErrChainDisabled` | Network not bridging | Check status page |
| `bridge:ErrInvalidDestAddress` | Invalid destination | Check the address format of the target network |
| `names:ErrNameTaken` | Name taken | — |
| `names:ErrNameExpired` | Name expired | Register it again once the grace period ends |
| `names:ErrInvalidName` | Invalid name | 3–20 characters: a–z, 0–9 and inner hyphens |
| `nftlaunch:ErrPhaseNotActive` | Mint not live | Check the mint schedule |
| `nftlaunch:ErrSoldOut` | Sold out | Look for it on the market |
| `nftlaunch:ErrNotTransferable` | Badge is soulbound | Badges stay with the wallet that earned them |
| `nftmarket:ErrMaxTotalExceeded` | Prices changed | Refresh and review the total |
| `nftmarket:ErrOfferExpired` | Offer expired | Refresh |
| `nftmarket:ErrNotOwner` | Not your NFT | Refresh: it may have been sold |
| `token:ErrSendToTA` | Not a wallet address | That is a token address. Send to a wallet |
| `token:ErrTaExists` | Token already exists | Retry: a new salt is generated |
| `token:ErrInvalidMetadata` | Invalid token details | Check the image link and socials |
| `amm:ErrZeroOutput` / `launchpad:ErrZeroOutput` | Amount too small | Increase the amount |
| `amm:ErrInsufficientLiquidity` / `launchpad:ErrInsufficientLiquidity` | Not enough liquidity | Try a smaller amount |
| `amm:ErrPoolNotFound` / `amm:ErrInvalidRoute` | Route changed | Refresh the quote |
| `amm:ErrPoolExists` | Pool already exists | Add liquidity to the existing pool |
| `amm:ErrDenomOnCurve` | Coin is still on its curve | Trade it on the curve until it graduates |
| `launchpad:ErrCurveNotFound` | Coin not found | Check the token address |
| `launchpad:ErrTaSuffix` | Address search failed | Retry: a new salt is generated |
| `launchpad:ErrDevBuyTooLarge` | First buy too large | Lower your first buy |
| `launchpad:ErrNothingToClaim` | Nothing to claim | — |

---

## §11. Moderation (display layer only)
- The chain is censorship-resistant: moderation affects only our UI and API.
- `POST /reports {kind: 'token'|'comment'|'collection'|'profile', id, reason: 'scam'|'nsfw'|'impersonation'|'spam'|'other', note}`.
- Moderators (allowlist of addresses in env `MODERATORS`, comma-separated) get the admin endpoints `/admin/*` (§3): `hide`, `unhide`, `verify`, `delete comment`, the report queue, the log. `token`, `comment`, `collection` and `profile` can be hidden. Every action is written to the `moderation_log` (who, what, when, source: `admin` or `internal`). Without a moderator session the answer is 403 `FORBIDDEN`.
- Hidden entities (`hidden: true`) do not appear in lists, trends or Pulse. The UI opens a direct link to such an entity with a "Hidden by moderators · show anyway" banner.
- `verified` is a curated list (our test tokens, bridged assets).

---

## §12. Internal and infrastructure contracts

### §12.1 Internal APIs (for services)
Header `authorization: Bearer {INTERNAL_TOKEN}`. Access only from an IP allowlist or over a private network.
| Path | For whom | Purpose |
|---|---|---|
| `GET /internal/quests/check?address&quest&params` | P17 | `{done: boolean, progress: number, target: number, evidence: string[]}` |
| `GET /internal/address/:addr/meta` | P09, P17 | `{firstSeen, firstFunder, txCount, volumeQuote, xLinked, x, fundedCount}` (anti-sybil): `x = {id, handle, createdAt, followers} \| null` (`id` is the X user id: one claim per X account in P09); `txCount` counts txs the address signed; `fundedCount` is how many addresses this address funded first |
| `POST /internal/session/revoked` | P17 | body `{sig}` (the signature half of a `degen_session` cookie, 43 base64url characters; never in a URL) → `{revoked: boolean}`: whether the API signed that session out. The quests functions check every valid cookie with it: a signed-out session is no session; when the API cannot answer, reads go on signed out and writes fail |
| `POST /internal/hidden` | moderation | bulk hide: `{operator, hide: boolean, items: [{kind, id}]}`, up to 500 items, logged with source `internal` |

The IP allowlist is `INTERNAL_ALLOWED_IPS` (IPs and CIDRs, comma-separated). When it is empty, only private networks and loopback are allowed. The moderation route `POST /internal/hidden` must also come from `INTERNAL_ADMIN_ALLOWED_IPS` (same format; empty = private networks and loopback), so opening `INTERNAL_ALLOWED_IPS` for serverless callers (P17) never opens moderation: otherwise 403 `FORBIDDEN`. The token is compared in constant time. Without `INTERNAL_TOKEN` the endpoints answer 503.

Quest types understood by `/internal/quests/check`: `swap_volume`, `swap_count`, `curve_buy_count`, `launch_token`, `token_graduated`, `add_liquidity`, `bridge_in`, `bridge_out`, `nft_mint`, `nft_trade`, `name_register`, `stake`, `validator_active`, `use_app` (by memo tag). Parameters are passed in `params` as JSON.

Parameters (P06; unknown keys → 400). Amounts (`min`, `minTrade`) are integer strings in base units (§1.1). `since` is Unix ms, the start of the quest window; without it the whole history counts. `count` defaults to 1.

| Type | `params` | What counts; `progress` / `target` |
|---|---|---|
| `swap_volume` | `{min, minTrade?, since?}` | AMM pool swap volume on the DEGEN side, only swaps of at least `minTrade`; progress and target in whole DEGEN, `done` is decided in base units |
| `swap_count` | `{count?, minTrade?, since?}` | AMM pool swaps of at least `minTrade` |
| `curve_buy_count` | `{count?, distinct?, minTrade?, since?}` | curve buys of at least `minTrade`; with `distinct`, the number of different tokens |
| `launch_token` | `{count?, since?}` | tokens created by the address |
| `token_graduated` | `{count?, since?}` | tokens created by the address that graduated |
| `add_liquidity` | `{count?, since?}` | pool creation and liquidity adds |
| `bridge_in`, `bridge_out` | `{count?, since?}` | successful bridge transfers in that direction |
| `nft_mint` | `{count?, collection?, since?}` | mints, optionally in one collection |
| `nft_trade` | `{count?, side?: 'buy'\|'sell'\|'any', since?}` | marketplace trades (self-trades do not count) |
| `name_register` | `{count?, primary?: false, since?}` | name registrations; with `primary: true` a primary name is also required and counts as the last step |
| `stake` | `{min?: "1"}` | current delegations of the address (chain REST); progress and target in whole DEGEN |
| `validator_active` | `{days?: 7, uptime?: 95}` | the address's operator: bonded, not jailed, signing for at least `days` days with uptime ≥ `uptime`%; progress is the covered days |
| `use_app` | `{app, count?, since?}` | successful transactions of the address with memo tag `app` (§1.6) |

Anti-wash: swaps and curve buys in a token created by the trader do not count in `swap_*` and `curve_buy_count`. `evidence` holds up to 10 tx hashes (for `stake`, validator addresses; for `validator_active`, the operator and uptime).

### §12.2 Service metrics for monitoring (P04)
Each service on the `services` servers exposes Prometheus metrics at `GET /metrics` on `127.0.0.1:<metrics_port>` (the port is set in the inventory's `services_apps`). From outside only the monitoring host reads them: the service nginx proxies `/<name>/metrics` on port 9102, and ufw closes that port to everyone except the monitoring IP. Alert rules: `infra/monitoring/prometheus/rules/degen.rules.yml`.

| Metric | Type | Service | Meaning | Alert |
|---|---|---|---|---|
| `degen_indexer_lag_blocks` | gauge | P06 indexer | chain height minus the last indexed block | `DegenIndexerLag`: > 10 blocks for 2 min |
| `degen_bridge_paused{side}` | gauge 0/1 | P14 bridge-attester | 1 when the bridge is paused on a side (`degen` or an external network id), by the circuit breaker or by hand | `DegenBridgePaused`: any side = 1 for 1 min |
| `degen_bridge_reconcile_ok{chain,asset}` | gauge 0/1 | P14 bridge-attester | 0 when the vault on the origin network holds less than the wrapped supply on Degen (checked every 5 min; a mismatch also auto-pauses) | `DegenBridgeReconcileMismatch`: = 0, critical, at once |
| `degen_bridge_oldest_pending_seconds{chain,stage}` | gauge | P14 bridge-attester | age of the oldest item in a stage: `signing` (withdrawals collecting signatures), `release` (signed, not paid out), `queued` (deposits over the daily window) | `DegenBridgeSigningStuck`: `signing` > 900 s for 5 min; `DegenBridgeReleaseStuck`: `release` > 1800 s for 5 min |
| `degen_bridge_gas_balance{side,wallet}` | gauge | P14 bridge-attester | balance of a gas wallet in base units (relayers on external networks, the operator on Degen); alerting only, never used as an amount | `DegenBridgeGasLow`: below the per-side threshold (TUNE) for 5 min |
| `degen_faucet_balance_low` | gauge 0/1 | P09 faucet | 1 when the faucet balance is below the threshold; the comparison is done in `BigInt` inside the service, the amount is not exported as a metric | `DegenFaucetBalanceLow`: = 1 for 5 min |
| `degen_faucet_queue` | gauge | P09 faucet | claims waiting for a batch (`queued`) | `DegenFaucetQueueBacklog`: > 500 for 5 min |
| `degen_faucet_send_errors_total` | counter | P09 faucet | batches the chain rejected or that failed to broadcast | `DegenFaucetSendErrors`: any increase within 10 min |
| `up` (Prometheus) | — | all with a `metrics_port` | the target answers | `DegenServiceDown`: = 0 for 2 min |

Other P14 bridge-attester metrics (dashboards): `degen_bridge_backlog{chain,stage}` (items per stage, same stages), `degen_bridge_reconcile_margin{chain,asset}` (vault minus wrapped supply, negative is a shortfall; alerting only), `degen_bridge_cursor{chain}`, `degen_bridge_scan_lag{chain}`, `degen_bridge_votes_total{chain,result}`, `degen_bridge_signatures_total{chain,result}`, `degen_bridge_payload_mismatch_total{chain}`, `degen_bridge_releases_total{chain,result}`, `degen_bridge_reconcile_runs_total{result}`, `degen_bridge_auto_pause_total{side}`, `degen_bridge_rejections_pending`, `degen_bridge_errors_total{component}`. Default port 9467. Runbook: `infra/runbooks/bridge.md`.

Other P09 faucet metrics (dashboards): `degen_faucet_claims_total{result}` (`accepted` or the refusal reason), `degen_faucet_paid_total{status}` (`confirmed` / `failed` claims), `degen_faucet_batch_size` (histogram). Default faucet metrics port 9466.

Other P06 metrics (dashboards, no alerts): indexer — `degen_indexer_height`, `degen_block_process_ms` (histogram), `degen_indexer_trades_total`, `degen_indexer_block_errors_total`, `degen_indexer_ws_published_total`, `degen_stats_tick_ms`, `degen_nft_metadata_fetch_total`; api — `degen_ws_clients`, `degen_ws_msgs_per_sec`, `degen_ws_messages_sent_total`, `degen_ws_slow_consumers_total`, `degen_http_requests_total{route,method,status}`, `degen_http_request_ms{route}`. Default ports: indexer 9464, api 9465 (`METRICS_PORT`).

Prometheus job names: `indexer`, `api`, `faucet`, `bridge-attester` (the `job` field in `services_apps`). RPC proxies also expose `degen_proxy_http_requests_total{vhost,code}` (mtail over the nginx log); the `DegenRpc5xx` alert is based on it.

### §12.3 Network manifest `peers.json` (P04)
Published by the network's RPC proxy at `https://rpc.{DOMAIN}/peers.json` (devnet: `https://rpc.devnet.{DOMAIN}/peers.json`). The state sync trust point is refreshed by a timer every 10 minutes. A snapshot without a trust point lives in the hub: `apps/hub/public/peers.json` (testnet) and `apps/hub/public/devnet/peers.json`, and P16 serves it as `https://{DOMAIN}/peers.json`. JSON Schema: `infra/public/peers.schema.json`. Readers: `infra/public/install.sh`, the hub (P16, the "Run a validator" page), external validators.

```json
{
  "schemaVersion": 1,
  "network": "devnet",
  "chainId": "degen-devnet-1",
  "updatedAt": "2026-12-08T12:00:00Z",
  "genesis": { "url": "https://rpc.devnet.{DOMAIN}/genesis.json", "sha256": "<hex>" },
  "binaries": [
    { "name": "genesis", "version": "v0.1.0", "height": 1,
      "assets": { "linux/amd64": { "url": "https://rpc.devnet.{DOMAIN}/bin/degend-v0.1.0-linux-amd64", "sha256": "<hex>" } } },
    { "name": "v0.2.0", "version": "v0.2.0", "height": 120000, "assets": { "…": "…" } }
  ],
  "cosmovisor": { "version": "v1.7.3", "assets": { "linux/amd64": { "url": "…", "sha256": "<hex>" } } },
  "seeds": ["<node id>@<ip>:26656"],
  "persistentPeers": ["<node id>@<ip>:26656"],
  "endpoints": { "rpc": ["https://rpc.devnet.{DOMAIN}"], "rest": ["https://rest.devnet.{DOMAIN}"], "grpc": ["grpc.devnet.{DOMAIN}:443"] },
  "stateSync": { "enabled": true, "rpcServers": ["https://rpc.devnet.{DOMAIN}", "https://rpc.devnet.{DOMAIN}"],
                 "trustHeight": 118000, "trustHash": "<HEX>", "trustPeriod": "16h0m0s", "snapshotInterval": 1000 },
  "dockerImage": "ghcr.io/<owner>/degend"
}
```

Rules:
- `binaries`: the genesis binary first, then each upgrade in height order. `name` is the upgrade plan name (the Cosmovisor folder `upgrades/<name>`), `version` is what the node reports in `abci_info.version`. Every file is checked by `sha256`.
- `persistentPeers`: only public full nodes (RPC). Validators are not in the manifest: they are hidden behind RPC and seed (`private_peer_ids`).
- A client with state sync starts on the binary from `binaries` with the largest `height` not above the snapshot height (`snapshotInterval` × ⌊(tip − 2) / `snapshotInterval`⌋), and stages the later ones in `upgrades/<name>`: a snapshot can be older than the last upgrade.
- `trustHeight = 0` and an empty `trustHash` mean there is no trust point yet (a young chain or the hub snapshot). Then the client takes the block 2000 below the tip through RPC.
- `trustPeriod` is 2/3 of `unbonding_time` (01 §4).
- `dockerImage` is the repository without a tag. The image tag equals the binary `version`.
- A breaking format change bumps `schemaVersion`.

### §12.4 Bridge networks `bridge.json` (P14)
`packages/config/bridge.json` (JSON Schema `packages/config/bridge.schema.json`) lists the external networks and assets of the federated testnet bridge per environment: `networks.local` (the E2E stand: anvil and `solana-test-validator`), `networks.devnet` and `networks.testnet` (Base Sepolia, Solana devnet). `@degen/config` exports it as `BRIDGE`, `bridgeNetwork(env)`, `bridgeChain(id)`, `bridgeExplorerTx/Address`, `BRIDGE_NATIVE_ASSET` and `BRIDGE_RELEASE_DOMAIN` (`{CODENAME}_BRIDGE_V1`). Readers: `apps/bridge`, `services/bridge-attester`, `infra/bridge-stand`, the deploy scripts.

| Field | Meaning |
|---|---|
| `chains[].id` | network id, equal to `ChainConfig.id` of x/bridge params (01 §12): `base-sepolia`, `solana-devnet`, `evm-local`, `solana-local` |
| `chains[].kind` | `evm` or `solana` |
| `chains[].name`, `nativeSymbol` | display name and coin symbol (UI) |
| `chains[].evmChainId` | EIP-155 chain id (EVM only; goes into the release digest) |
| `chains[].confirmations` | blocks the attesters wait for on EVM; 0 on Solana (`finalized` commitment) |
| `chains[].blockTimeMs` | for the expected time in the UI |
| `chains[].rpc`, `ws` | public endpoints (an attester overrides them with its own RPC in env `BRIDGE_RPC_<ID>`) |
| `chains[].bridgeAddress` | the bridge contract (EIP-55) or program id (base58); `null` until deployed, and the UI then shows the network as "not deployed" and refuses transfers |
| `chains[].explorerTx`, `explorerAddress` | URL templates with `{tx}` / `{address}`; `null` on local networks |
| `chains[].faucets[]` | `{label, url}` links to public test faucets |
| `assets[]` | `{chain, address, symbol, name, decimals, minAmount, maxPerTx, dailyLimit}`; `address` is the token contract or SPL mint, the zero address (EVM) or `11111111111111111111111111111111` (Solana) is the native coin; limits are base-unit integer strings mirrored in x/bridge params (the chain enforces them, the UI only previews) |
| `unverified[]` | notes on values not yet checked against a live deployment |

Rules: the chain is the source of truth for limits and the pause flag (`Query/Limits`, `Query/Status`); `bridge.json` and x/bridge params must list the same networks and assets, and the attesters refuse to start when their keys are not in the params. Changing a network id or an asset address after deployment requires a new asset (registered assets are fixed, 01 §12).


### §12.5 Security headers of the static apps (P19)
Every Netlify app ships `_headers` generated at build time from `@degen/config/headers` (Vite apps: `securityHeaders(app)` from `@degen/ui/vite`; the hub: its prerender; docs: `scripts/headers.ts`). wallet-web keeps its own policy in `netlify.toml` (P08). The waitlist (a Cloudflare Worker, §3.3) writes its own stricter `_headers` in `apps/waitlist/scripts/headers.ts` from the same building blocks: `connect-src 'self'` only (it talks to its own Worker, not to the network), Turnstile in `script-src` and `frame-src`, the same base headers plus HSTS, and its build fails on inline scripts, inline handlers and `javascript:` URLs.

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'`; `script-src 'self'` + sha256 of inline scripts (docs adds `'wasm-unsafe-eval'`, faucet adds the Turnstile host); `style-src 'self' 'unsafe-inline'`; `img-src 'self' data: blob: https:`; `font-src 'self' data:`; `connect-src 'self'` + the origins of the network's `rpc`, `rpcWs`, `rest`, `api`, `apiWs` and of every app URL (bridge adds the `bridge.json` RPC/WS origins); `frame-src 'self'` (faucet adds Turnstile); `worker-src 'self' blob:`; `manifest-src 'self'`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`; `upgrade-insecure-requests` outside the localnet |
| `X-Frame-Options` | `DENY` (not on the screener embed) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |

The screener lists its app routes one by one with `frame-ancestors 'none'` and gives `/embed/*` and `/embed.html` `frame-ancestors *` (Netlify combines every matching rule, so the two sets never overlap); the screener app also refuses to render inside a frame. A new external origin an app must reach (a vendor script, another RPC) is added in `headers.ts`, never by loosening `default-src`. An inline event handler or a `javascript:` URL in built HTML fails the build.
---

## §13. Changelog
| Date | Block | Change | Affected |
|---|---|---|---|
| — | init | first version of the contracts | all |
| 2026-12-08 | P00 | §4: added the TS block `ws.ts` (channels, payload per channel, client and server messages, `WS_LIMITS`). A formalization of the protocol with no behavior change. `@degen/types` 0.1.0 | P05, P06, P13 |
| 2026-12-08 | P01 | §10: error mappings `token:ErrSendToTA`, `token:ErrTaExists`, `token:ErrInvalidMetadata` (x/token codes from 01 §6). TS types unchanged. `@degen/types` 0.2.0 | P05, P06 |
| 2026-12-08 | P02 | §9: exact formats of `amm.json` and `launchpad.json`. §10: error mappings `amm:*` and `launchpad:*` (codes from 01 §7–§8). TS types unchanged. `@degen/types` 0.3.0 | P05, P06, P10, P11, P13 |
| 2026-12-08 | P03 | §9: `merkle.json` format (`{addresses, rootHex, proofs}`, trees of 1, 7 and 1000 addresses). §10: error mappings `names:ErrNameExpired`, `names:ErrInvalidName`, `nftlaunch:ErrPhaseNotActive`, `nftlaunch:ErrSoldOut`, `nftlaunch:ErrNotTransferable`, `nftmarket:ErrMaxTotalExceeded`, `nftmarket:ErrOfferExpired`, `nftmarket:ErrNotOwner` (codes from 01 §9–§11). TS types unchanged. `@degen/types` 0.3.0 | P05, P15, P16, P17 |
| 2026-12-08 | P04 | §12.2: service metrics for monitoring (`degen_indexer_lag_blocks`, `degen_bridge_paused`, `degen_faucet_balance_low`, job names). §12.3: the `peers.json` network manifest (schema `infra/public/peers.schema.json`). §12 renamed; its former content is now §12.1. TS types unchanged. `@degen/types` 0.4.0 | P06, P09, P14, P16, P19 |
| 2026-12-09 | P05 | §9: exact `adr036.json` format (fields `name` and `signBytesHex` added so that both the sign doc and the signature can be checked; 4 cases). TS types and endpoints unchanged. `@degen/types` 0.5.0 | P06 |
| 2026-12-09 | P06 | §1.6: boosts are counted from `MsgFundCommunityPool` with memo `degen:app=screener;v=1;boost=<ta>` (`MsgSend` to the treasury is blocked), plus the `boostScore` formula. §2: `NetworkStatus.service?: ServiceHealth` (REST `/v1/status` only, not WS). §3: `/admin/*`, `/openapi.json` and `/healthz` endpoints, per-address write limits. §4: `tx:{hash}` catch-up from the DB, hub limits (50 connections per IP, 4 KB messages, 1013 for slow clients). §6: X linking details (`degen_x_oauth` cookie, token revocation, `?x=` codes). §7: CDN path rewrite, `MEDIA_DIR` on localnet. §11: `MODERATORS`, the action log. §12.1: `x` and `fundedCount` in `meta` (additive), the `POST /internal/hidden` body, `INTERNAL_ALLOWED_IPS`, parameters of every quest type. §12.2: the remaining service metrics. `@degen/types` 0.6.0 | P05, P07–P19 (every app reads the API), especially P09, P12, P13, P16, P17 |
| 2026-12-09 | P11 | §2: optional `Token.replies` (visible comments in the thread) and `Token.nsfwReports` (distinct reporters with an open `nsfw` report), filled by every token list and `tokens:new` / `pulse:*` payloads; they feed the Pump board cards and its "Hide NSFW reports" filter. §3: `GET /comments?author=` lists one address's comments across tokens (`ta` or `author` is required). Additive, no behavior change for existing callers. `@degen/types` 0.7.0 | P06 (API), P05 (SDK `commentsByAuthor`), P12, P13, P16 (may show the counts) |
| 2026-12-09 | P09 | §3: public `GET /wallets/:addr/meta` (`firstSeen`, `firstFunder`, `txCount`; SDK `walletMeta`) for Scan. §3.1: Faucet API (`POST /claim`, `GET /claim/:id`, `GET /status`, `GET /me`, error `reason`/`retryAt`, limits, batching, the localnet-only `FAUCET_MOCK_X`). §12.1: `meta.x.id` (additive) and the `txCount` meaning. §12.2: `degen_faucet_queue`, `degen_faucet_send_errors_total` with alerts, dashboard metrics. TS: new file `faucet.ts` (`FaucetClaim`, `FaucetStatus`, `FaucetEligibility`, `FaucetDenyReason`, `FaucetClaimStatus`, `FaucetErrorBody`). `@degen/types` 0.8.0 | P08, P13, P16, P17 (faucet links and eligibility, address meta), P19 |
| 2026-12-09 | P12 | §2: new `BoostedToken` and `MarketStats` (additive); optional `TokenStats.volumeBuyQuote`, `buyers`, `sellers` (buy/sell split for the token page). §3: `/tokens` accepts `window` for `sort=trending`, the sorts `change5m` and `change6h`, and `order=asc`; new `GET /boosts` (Top boosted row) and `GET /stats/market` (24 h network totals). Existing responses unchanged. `@degen/types` 0.9.0 | P05, P06, P13, P16 |
| 2026-12-09 | P08 | §5: provider error codes (`PROVIDER_ERROR_CODES`: 4001, 4002 request expired after 5 minutes, 4100, 4200, 4900, 4901, -32602, -32603), event payloads, `getAccount` → `null` without `connect`, request queue and fee `auto` semantics, `signAndBroadcast` resolves after CheckTx, discovery `icon`, the web wallet popup provider (`wallet.{DOMAIN}/connect?origin=…`, `postMessage` protocol) and the SDK kind `degen-web`. `@degen/types` 0.10.0 | P05, P09–P17 (every app that connects a wallet) |
| 2026-12-14 | P17 | §3.2: Quests API (`/state`, `/profile`, quest `open`/`verify`, `/daily`, `/leaderboard`, `/referrals`, badges and their art and metadata, `/health`), rules (server-side checks, ledger idempotency keys, the daily multiplier, referral qualification, anti-sybil review, soulbound badge minting), error `reason`/`retryAt`. TS: new file `quests.ts` (`QuestsState`, `QuestView`, `QuestsMe`, `QuestVerifyResult`, `DailyResult`, `Leaderboard`, `Referrals`, `BadgeView`, `QuestDenyReason`, …). Uses §6 sessions and §12.1 internal APIs unchanged. `@degen/types` 0.11.0 | P05 (SDK `DegenQuests`), P16 (hub campaign block, docs), P18 (bot quests), P19 |
| 2026-12-14 | P13 | §2: optional `TerminalSettings.slippagePoolBps` (AMM pool slippage; `slippageBps` stays the bonding-curve tolerance) and a doc comment on the per-column `pulseFilters`. §3: `/me/settings/terminal` defaults are now curve 10 %, pool 3 %, hotkeys off; `PUT` answers with the defaults filled in, like `GET`. Additive: old clients that never send `slippagePoolBps` keep working. `@degen/types` 0.12.0 | P06 (API), P13, P18 (may read the terminal settings) |
| 2026-12-14 | P15 | §2: new `NftWindow`, `NftWindowStats`, `NftHolder`, `NftHistoryPoint`, `NftAllowlist`, `NftCollectionUpload`; optional `NftCollection.stats.windows` (1h/24h/7d volume, sales, change) and `NftCollection.banner`; optional `NetworkStatus.blockTime` (mint timers follow the chain clock). §3: `/nft/collections` takes `window`, `creator`, `verified`; `/wallets/:addr/nfts` takes `listed`; `/nft/collections/:addr/activity` takes `nft`; new `GET /wallets/:addr/nft-activity`, `GET /wallets/:addr/nft-offers`, `GET /nft/collections/:addr/holders`, `GET /nft/collections/:addr/history`, `GET /nft/allowlists/:root`, `POST /media/collection`, `PUT /nft/collections/:addr/profile`. §7: `kind=nft` uploads (own quota), collection folders and allowlists (`POST /media/collection`, `NFT_URI_BASE_URL`, localnet `METADATA_URL_ALIAS`), collection images stored as display URLs. Additive; collection `image` is now `ipfs://` resolved through `IPFS_GATEWAY` like item images. `@degen/types` 0.13.0 | P05 (SDK methods), P06 (API, indexer), P08, P09, P16 (collection images), P17 (badge collections) |
| 2026-12-14 | P14 | §2: `Activity.txHash` is `''` for block-level rows: x/bridge mints queued deposits in its end blocker, and their `bridge_in` rows carry the id `{height}:{txCount}:{n}`, the minted amount and the summary "Bridged {amount} {symbol} in from {network}"; `NetworkStatus.paused.bridge` reflects x/bridge params. §3: `/wallets/:addr/activity` accepts a comma-separated `kind` list (SDK `activity(addr, {kind: [...]})`). §8: bridge links `&amount`, the withdrawal direction, `/tx/{trackId}`, `/history`, `/status`. §9: exact `bridge.json` vector format. §10: error mappings `bridge:ErrAmountTooSmall`, `bridge:ErrAssetDisabled`, `bridge:ErrChainDisabled`, `bridge:ErrInvalidDestAddress`. §12.2: bridge-attester metrics and alerts (`degen_bridge_paused{side}`, reconcile, stuck stages, gas). §12.4: `bridge.json` networks config. TS: a doc comment on `Activity.txHash`. `@degen/types` 0.14.0 | P05, P06, P13, P16, P17, P19 |
| 2026-12-14 | P19 | §12.1: `INTERNAL_ADMIN_ALLOWED_IPS` (moderation `POST /internal/hidden` needs its own allowlist, empty = loopback only; the read-only internal routes keep `INTERNAL_ALLOWED_IPS`). New §12.5: every static app ships Netlify `_headers` with a Content-Security-Policy generated by `@degen/config/headers` (`connect-src` = the network's RPC, REST, API and WS origins plus the app origins; `frame-ancestors 'none'` except the screener `/embed/*`). No DTO changes; `@degen/types` 0.15.0 (docs only, TS types unchanged) | P06, P09, P17, every app |
| 2026-12-16 | waitlist | §3.3: Waitlist API of the pre-launch site (`/state`, X sign-in `/auth/x/start` and `/auth/x/callback`, `/auth/logout`, task `open`/`verify`, `/me/email`, `/me/delete`, `/leaderboard`, `/health`), rules (Worker-defined tasks, timer and post-link checks, recruits, ledger idempotency keys, spot in line, review hold), error `reason`/`retryAt`. TS: new file `waitlist.ts` (`WaitlistState`, `WaitlistTask`, `WaitlistMe`, `WaitlistVerifyResult`, `WaitlistLeaderboard`, `WaitlistDenyReason`, …). New and self-contained: no existing endpoint or type changes. §12.5: the waitlist's own stricter `_headers` (`connect-src 'self'`, Turnstile). `@degen/types` 0.16.0 | P05 (SDK `DegenWaitlist`), P16 (the hub may link the waitlist before launch), P17 (recruits can be imported later), P19 |
| 2026-12-20 | rebrand | §9: `adr036.json` regenerated because the sign-in message carries the public name, now `MAW Chain`. Format, fields and endpoints unchanged. §1, §9: addresses are `maw1…` (HRP `maw`, 01 §1): every vector (`ta.json`, `merkle.json`, `bridge.json`, `adr036.json`) and the amino golden regenerated, address examples updated. §3.3: waitlist task copy softened (`invite` task title "Invite friends"); task ids, rewards and rules unchanged; the waitlist moved off the home page to `/waitlist/`, so the X callback redirects to `/waitlist/?x=<WaitlistXResult>#enlist` and `refLink` is `{site}/waitlist/?ref={refCode}` | P06, P09, P17 (re-run vector checks), waitlist |
| 2026-12-20 | emoji address | §8.1 (new): emoji addresses, a second way to write an account address (20 bytes as emoji of a fixed 256-emoji alphabet + 2 checksum emoji over the HRP and the bytes); display and input only, the chain and every API keep `maw1…`. §9: new `emoji-address.json`. SDK: `toEmojiAddress`, `fromEmojiAddress`, `isEmojiAddress`, `looksLikeEmojiAddress`, `parseAccountInput`, `shortEmojiAddress`, `EMOJI_ALPHABET`; `parseRecipient` gains `kind: 'emoji'`. Affected blocks: P05 (SDK), P08 (wallet send and receive), P10 (scan search and address page), P12 (faucet), P13 (tracker), P14 (bridge recipient), P16 (names transfer). |
| 2026-12-20 | wallet MAW | §8.1 "Where it appears": the wallet shows the emoji spelling in more places (Your address, the balance card, the account list, request windows, account addresses in tx reviews, the Send preview of a typed `maw1…`). `<EmojiAddress>` gains `display="grid"`. Display only: no wire format, DTO or provider change. | P08 (wallet) |
| 2026-12-20 | waitlist queue | §3.3: the waitlist is a plain line by sign-up order. Removed: tasks (`POST /tasks/:id/open`, `POST /tasks/:id/verify`), points, recruits and `?ref=` codes, `GET /leaderboard`, the post check (`X_BEARER_TOKEN`, `X_VERIFY_POSTS`, `X_LAUNCH_POST_ID`). New: `GET /me/avatar` (the caller's X picture through the Worker, for the share card drawn in the browser) and `WaitlistMe.avatar`. `spot` is the sign-up order among entrants in line. TS: `WaitlistTask`, `WaitlistTaskState`, `WaitlistVerification`, `WaitlistRules`, `WaitlistVerifyResult`, `WaitlistLeaderboard`, `WaitlistLeaderboardEntry` removed; `WaitlistMe` loses `refCode`, `refLink`, `points`, `recruits` and gains `avatar`; `WaitlistState` loses `rules` and `tasks`; `WaitlistDenyReason` drops the task reasons and gains `NO_AVATAR`. D1 migration `0002_queue.sql`. | waitlist |
| 2026-12-20 | MAW apps | §3 `GET /search`: an emoji address (§8.1) in `q` is read as the `maw1…` account it spells, so ⌘K finds it in every app; a broken one stays free text. The address result's `sub` and the name label use the TLD from config instead of a literal. Response shape unchanged. §1, §8: the domain is `mawchain.com` (01 §17). Affects: P06, P09, P16 and every app with ⌘K |
| 2026-12-20 | security | §3.3: the waitlist session token is bound to the entrant's X account and session epoch; `POST /auth/logout` ends every copy of the session; Turnstile tokens must come from `SITE_URL`'s hostname (D1 migration `0003_session_epoch.sql`; old session cookies are refused once). §3.2 and §12.1: `POST /internal/session/revoked` (`{sig}` → `{revoked}`), and the quests functions treat a session signed out at the API as no session. §4: the hub runs in its own API processes (`API_ROLE=ws`/`rest`), invisible to clients. §1.8: localhost origins only on local and devnet. §7: uploads over 25 megapixels (all frames counted) are refused. SDK clients (`DegenApi`, `DegenFaucet`, `DegenQuests`, `DegenWaitlist`) raise `BAD_RESPONSE` (502) for a 2xx answer that is not JSON. Affects: P05, P06, P17, waitlist, P19 |
| 2026-12-21 | waitlist X sign-in | §3.3: new `GET /auth/x/start`, the direct sign-in: a tap on the site navigates there and the Worker answers with the X consent screen in one hop (cookie and redirect), only for a top-level navigation from the site on `SITE_URL`'s host; other sites, embeds, other hosts and a Worker with Turnstile land on `/waitlist/#enlist`. `POST /auth/x/start` stays for the Turnstile path. The site has one public origin, `SITE_URL`, which the build also prints. TS: `WaitlistXResult` gains `limited` (too many sign-in starts or callbacks from one IP). SDK: `DegenWaitlist.xSignInUrl()` | waitlist, P05 (SDK) |
