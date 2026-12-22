/**
 * DegenApi: typed client of the indexer REST API (02 §3), DTOs from @degen/types.
 * Idempotent requests retry on 5xx with backoff; errors are ApiError with the API code
 * (02 §1.5). The session cookie (02 §6) rides along via `credentials: 'include'`.
 * Until P06 ships, `pnpm --filter @degen/sdk mock` serves the same API from fixtures (MOCK).
 */
import type { DegenEnv } from '@degen/config';
import type {
  Activity,
  ActivityKind,
  Address,
  BlockSummary,
  BoostedToken,
  Candle,
  Comment,
  Holder,
  MarketStats,
  NameRecord,
  NetworkStatus,
  NftActivity,
  NftAllowlist,
  NftCollection,
  NftCollectionUpload,
  NftHistoryPoint,
  NftHolder,
  NftItem,
  NftWindow,
  Offer,
  Page,
  Pool,
  Portfolio,
  Profile,
  PulseColumn,
  SearchResult,
  Session,
  TerminalSettings,
  Timeframe,
  TokenAddress,
  TokenProfile,
  TokenWithStats,
  TopTrader,
  TrackedWallet,
  Trade,
  TxSummary,
  UnixMs,
  ValidatorInfo,
  Window,
} from '@degen/types';
import { resolveNetwork, type Network } from './config.ts';
import { ApiError } from './errors.ts';
import {
  isNotJson,
  notJsonMessage,
  request,
  type FetchLike,
  type HttpOptions,
  type RequestOptions,
} from './http.ts';
import type { NameResolver } from './names.ts';

export interface DegenApiOptions {
  network?: Network | DegenEnv;
  /** Overrides network.api (e.g. the mock server). Must include `/v1`. */
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retries?: number;
  /** Default 'include' (session cookie on every subdomain). */
  credentials?: RequestCredentials;
}

export interface PageQuery {
  cursor?: string | null;
  /** 1..200 */
  limit?: number;
}

export type TokenSort =
  'trending' | 'new' | 'mcap' | 'volume24h' | 'change5m' | 'change1h' | 'change6h' | 'change24h';
export interface PulseFilters {
  minMcap?: string;
  maxMcap?: string;
  minHolders?: number;
  maxCreatorPct?: string;
  hasSocials?: boolean;
  q?: string;
}
export type NftItemSort = 'price_asc' | 'price_desc' | 'rarity' | 'id' | 'recent';
export interface NftTrait {
  trait_type: string;
  values: Array<{ value: string; count: number; floor: string | null }>;
}
export type ReportKind = 'token' | 'comment' | 'collection' | 'profile';
export type ReportReason = 'scam' | 'nsfw' | 'impersonation' | 'spam' | 'other';
/** `GET /wallets/:addr/meta` (02 §3): when the address first appeared and who funded it first. */
export interface AddressMeta {
  firstSeen: UnixMs | null;
  firstFunder: Address | null;
  txCount: number;
}

export interface TxDetail extends TxSummary {
  events: unknown[];
  rawLog: string;
}
/** `POST /media` kinds (02 §7): `nft` is launchpad art with its own quota (P15). */
export type MediaKind = 'image' | 'banner' | 'nft';
/** Body of `POST /media/collection` (02 §7, P15). Every image is a `POST /media` URL. */
export interface CollectionPublish {
  image?: string;
  description?: string;
  items?: Array<{
    name: string;
    image: string;
    attributes?: Array<{ trait_type: string; value: string | number | boolean }>;
  }>;
  placeholder?: { name: string; image: string };
  allowlists?: Array<{ addresses: Address[] }>;
}
export type NftCollectionSort = 'volume24h' | 'floor' | 'new' | 'trending';
export interface MediaUpload {
  sha256: string;
  url: string;
  width: number;
  height: number;
}

type Q = RequestOptions['query'];
const enc = encodeURIComponent;

export class DegenApi {
  readonly baseUrl: string;
  private readonly http: HttpOptions;

  constructor(opts: DegenApiOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? resolveNetwork(opts.network).api).replace(/\/+$/, '');
    this.http = {
      fetch: opts.fetch,
      timeoutMs: opts.timeoutMs ?? 15_000,
      retries: opts.retries ?? 2,
      credentials: opts.credentials ?? 'include',
    };
  }

  /** Raw call; prefer the typed methods. */
  async call<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await request(this.baseUrl, path, opts, this.http);
    if (res.status >= 200 && res.status < 300) {
      if (isNotJson(res)) throw new ApiError(502, 'BAD_RESPONSE', notJsonMessage(path));
      return res.body as T;
    }
    const err = (res.body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? (res.status >= 500 ? 'INTERNAL' : 'BAD_REQUEST'),
      err?.message ?? `API request failed with HTTP ${res.status}`,
    );
  }

  private get<T>(path: string, query?: Q, signal?: AbortSignal): Promise<T> {
    return this.call<T>(path, { query, signal });
  }

  private async getOrNull<T>(path: string, query?: Q, signal?: AbortSignal): Promise<T | null> {
    try {
      return await this.get<T>(path, query, signal);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  // ---------------------------------------------------------------- network, search
  status(signal?: AbortSignal): Promise<NetworkStatus> {
    return this.get('/status', undefined, signal);
  }
  search(q: string, signal?: AbortSignal): Promise<SearchResult[]> {
    return this.get('/search', { q }, signal);
  }

  // ---------------------------------------------------------------- tokens
  tokens(
    p: PageQuery & {
      sort?: TokenSort;
      /** trending window of `sort: 'trending'` (default h1) */
      window?: Window;
      /** `asc` walks the list from the bottom (losers for `change*`) */
      order?: 'desc' | 'asc';
      status?: 'curve' | 'graduated' | 'all';
      includeHidden?: boolean;
    } = {},
    signal?: AbortSignal,
  ): Promise<Page<TokenWithStats>> {
    return this.get(
      '/tokens',
      {
        sort: p.sort,
        window: p.window,
        order: p.order,
        status: p.status,
        cursor: p.cursor,
        limit: p.limit,
        includeHidden: p.includeHidden ? 1 : undefined,
      },
      signal,
    );
  }
  token(ta: TokenAddress, signal?: AbortSignal): Promise<TokenWithStats> {
    return this.get(`/tokens/${enc(ta)}`, undefined, signal);
  }
  trades(
    ta: TokenAddress,
    p: PageQuery & { trader?: Address; minQuote?: string; side?: 'buy' | 'sell' } = {},
    signal?: AbortSignal,
  ): Promise<Page<Trade>> {
    return this.get(
      `/tokens/${enc(ta)}/trades`,
      { cursor: p.cursor, limit: p.limit, trader: p.trader, minQuote: p.minQuote, side: p.side },
      signal,
    );
  }
  candles(
    ta: TokenAddress,
    p: { tf: Timeframe; from?: number; to?: number },
    signal?: AbortSignal,
  ): Promise<Candle[]> {
    return this.get(`/tokens/${enc(ta)}/candles`, { tf: p.tf, from: p.from, to: p.to }, signal);
  }
  holders(ta: TokenAddress, limit = 100, signal?: AbortSignal): Promise<Holder[]> {
    return this.get(`/tokens/${enc(ta)}/holders`, { limit }, signal);
  }
  topTraders(ta: TokenAddress, limit = 50, signal?: AbortSignal): Promise<TopTrader[]> {
    return this.get(`/tokens/${enc(ta)}/top-traders`, { limit }, signal);
  }
  tokenPools(ta: TokenAddress, signal?: AbortSignal): Promise<Pool[]> {
    return this.get(`/tokens/${enc(ta)}/pools`, undefined, signal);
  }
  tokenProfile(ta: TokenAddress, signal?: AbortSignal): Promise<TokenProfile | null> {
    return this.get(`/tokens/${enc(ta)}/profile`, undefined, signal);
  }
  /** auth: creator or metadata_admin only */
  putTokenProfile(
    ta: TokenAddress,
    body: { banner: string | null; links: TokenProfile['links'] },
  ): Promise<TokenProfile> {
    return this.call(`/tokens/${enc(ta)}/profile`, { method: 'PUT', body });
  }
  pulse(col: PulseColumn, f: PulseFilters = {}, signal?: AbortSignal): Promise<TokenWithStats[]> {
    return this.get(
      '/pulse',
      { col, ...f, hasSocials: f.hasSocials === undefined ? undefined : f.hasSocials ? 1 : 0 },
      signal,
    );
  }
  trending(window: Window, limit?: number, signal?: AbortSignal): Promise<TokenWithStats[]> {
    return this.get('/trending', { window, limit }, signal);
  }
  /** Top boosted tokens (display only: boosts never change trending, 02 §1.6). */
  boosts(limit?: number, signal?: AbortSignal): Promise<BoostedToken[]> {
    return this.get('/boosts', { limit }, signal);
  }
  /** Network totals over the last 24 h. */
  marketStats(signal?: AbortSignal): Promise<MarketStats> {
    return this.get('/stats/market', undefined, signal);
  }

  // ---------------------------------------------------------------- pools
  pools(
    p: PageQuery & { sort?: 'tvl' | 'volume24h' | 'new' } = {},
    signal?: AbortSignal,
  ): Promise<Page<Pool>> {
    return this.get('/pools', { sort: p.sort, cursor: p.cursor, limit: p.limit }, signal);
  }
  pool(id: number, signal?: AbortSignal): Promise<Pool> {
    return this.get(`/pools/${id}`, undefined, signal);
  }
  poolCandles(id: number, tf: Timeframe, signal?: AbortSignal): Promise<Candle[]> {
    return this.get(`/pools/${id}/candles`, { tf }, signal);
  }

  // ---------------------------------------------------------------- wallets
  portfolio(addr: Address, signal?: AbortSignal): Promise<Portfolio> {
    return this.get(`/wallets/${enc(addr)}/portfolio`, undefined, signal);
  }
  activity(
    addr: Address,
    p: PageQuery & { kind?: ActivityKind | readonly ActivityKind[] } = {},
    signal?: AbortSignal,
  ): Promise<Page<Activity>> {
    const kind = typeof p.kind === 'string' ? p.kind : p.kind?.join(',');
    return this.get(
      `/wallets/${enc(addr)}/activity`,
      { cursor: p.cursor, limit: p.limit, kind: kind || undefined },
      signal,
    );
  }
  walletTrades(
    addr: Address,
    p: PageQuery & { ta?: TokenAddress } = {},
    signal?: AbortSignal,
  ): Promise<Page<Trade>> {
    return this.get(
      `/wallets/${enc(addr)}/trades`,
      { cursor: p.cursor, limit: p.limit, ta: p.ta },
      signal,
    );
  }
  /** Public first-seen facts of an address (Scan "Funded by", 02 §3). */
  walletMeta(addr: Address, signal?: AbortSignal): Promise<AddressMeta> {
    return this.get(`/wallets/${enc(addr)}/meta`, undefined, signal);
  }
  created(addr: Address, signal?: AbortSignal): Promise<TokenWithStats[]> {
    return this.get(`/wallets/${enc(addr)}/created`, undefined, signal);
  }
  walletNfts(
    addr: Address,
    p: PageQuery & { collection?: string; listed?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<Page<NftItem>> {
    return this.get(
      `/wallets/${enc(addr)}/nfts`,
      {
        cursor: p.cursor,
        limit: p.limit,
        collection: p.collection,
        listed: p.listed ? 1 : undefined,
      },
      signal,
    );
  }
  /** NFT activity where the address is the sender or the receiver (P15 profile). */
  walletNftActivity(
    addr: Address,
    p: PageQuery = {},
    signal?: AbortSignal,
  ): Promise<Page<NftActivity>> {
    return this.get(
      `/wallets/${enc(addr)}/nft-activity`,
      { cursor: p.cursor, limit: p.limit },
      signal,
    );
  }
  /** Active offers the address made, or received on NFTs and collections it holds (P15). */
  walletNftOffers(
    addr: Address,
    side: 'made' | 'received',
    signal?: AbortSignal,
  ): Promise<Offer[]> {
    return this.get(`/wallets/${enc(addr)}/nft-offers`, { side }, signal);
  }

  // ---------------------------------------------------------------- nft
  nftCollections(
    p: PageQuery & {
      sort?: NftCollectionSort;
      /** trending window of `sort: 'trending'` (default h24, P15) */
      window?: NftWindow;
      creator?: Address;
      verified?: boolean;
    } = {},
    signal?: AbortSignal,
  ): Promise<Page<NftCollection>> {
    return this.get(
      '/nft/collections',
      {
        sort: p.sort,
        window: p.window,
        creator: p.creator,
        verified: p.verified ? 1 : undefined,
        cursor: p.cursor,
        limit: p.limit,
      },
      signal,
    );
  }
  nftCollection(addr: string, signal?: AbortSignal): Promise<NftCollection> {
    return this.get(`/nft/collections/${enc(addr)}`, undefined, signal);
  }
  nftItems(
    addr: string,
    p: PageQuery & { listed?: boolean; sort?: NftItemSort; traits?: Record<string, string[]> } = {},
    signal?: AbortSignal,
  ): Promise<Page<NftItem>> {
    return this.get(
      `/nft/collections/${enc(addr)}/items`,
      {
        listed: p.listed === undefined ? undefined : p.listed ? 1 : 0,
        sort: p.sort,
        traits: p.traits ? JSON.stringify(p.traits) : undefined,
        cursor: p.cursor,
        limit: p.limit,
      },
      signal,
    );
  }
  nftTraits(addr: string, signal?: AbortSignal): Promise<NftTrait[]> {
    return this.get(`/nft/collections/${enc(addr)}/traits`, undefined, signal);
  }
  nftActivity(
    addr: string,
    p: PageQuery & { kind?: NftActivity['kind']; nftId?: string } = {},
    signal?: AbortSignal,
  ): Promise<Page<NftActivity>> {
    return this.get(
      `/nft/collections/${enc(addr)}/activity`,
      { cursor: p.cursor, limit: p.limit, kind: p.kind, nft: p.nftId },
      signal,
    );
  }
  nftOffers(addr: string, signal?: AbortSignal): Promise<Offer[]> {
    return this.get(`/nft/collections/${enc(addr)}/offers`, undefined, signal);
  }
  nftItem(addr: string, id: string, signal?: AbortSignal): Promise<NftItem> {
    return this.get(`/nft/items/${enc(addr)}/${enc(id)}`, undefined, signal);
  }
  nftDrops(state: 'live' | 'upcoming' | 'ended', signal?: AbortSignal): Promise<NftCollection[]> {
    return this.get('/nft/drops', { state }, signal);
  }
  /** Top holders of a collection (P15). */
  nftHolders(addr: string, limit?: number, signal?: AbortSignal): Promise<NftHolder[]> {
    return this.get(`/nft/collections/${enc(addr)}/holders`, { limit }, signal);
  }
  /** Floor and volume buckets, oldest first: `1h` = 7 days, `1d` = 90 days (P15). */
  nftHistory(addr: string, tf: '1h' | '1d', signal?: AbortSignal): Promise<NftHistoryPoint[]> {
    return this.get(`/nft/collections/${enc(addr)}/history`, { tf }, signal);
  }
  /** The allowlist published under a phase's merkle root, or null when it was never published (P15). */
  nftAllowlist(rootHex: string, signal?: AbortSignal): Promise<NftAllowlist | null> {
    return this.getOrNull(`/nft/allowlists/${enc(rootHex.toLowerCase())}`, undefined, signal);
  }
  /** Publishes a collection's metadata folder and allowlists (session, 02 §7, P15). Not retried. */
  publishCollection(body: CollectionPublish): Promise<NftCollectionUpload> {
    return this.call('/media/collection', { method: 'POST', body });
  }
  /** Sets the collection banner (creator session; P15). */
  putCollectionProfile(
    addr: string,
    body: { banner: string | null },
  ): Promise<{ banner: string | null }> {
    return this.call(`/nft/collections/${enc(addr)}/profile`, { method: 'PUT', body });
  }

  // ---------------------------------------------------------------- names
  name(name: string, signal?: AbortSignal): Promise<NameRecord | null> {
    return this.getOrNull(`/names/${enc(name)}`, undefined, signal);
  }
  reverseName(addr: Address, signal?: AbortSignal): Promise<NameRecord | null> {
    return this.getOrNull(`/names/reverse/${enc(addr)}`, undefined, signal);
  }
  namesByOwner(addr: Address, signal?: AbortSignal): Promise<NameRecord[]> {
    return this.get(`/names/owner/${enc(addr)}`, undefined, signal);
  }

  /** NameResolver over the indexer: only ACTIVE names (not expired, not in grace) resolve. */
  nameResolver(now: () => number = Date.now): NameResolver {
    return {
      resolve: async (name) => {
        const r = await this.name(name);
        return r && !r.inGrace && r.expiresAt > now() ? r.owner : null;
      },
      reverse: async (address) => {
        const r = await this.reverseName(address);
        return r && !r.inGrace && r.expiresAt > now() && r.primaryFor === address ? r.name : null;
      },
    };
  }

  // ---------------------------------------------------------------- explorer
  blocks(p: PageQuery = {}, signal?: AbortSignal): Promise<Page<BlockSummary>> {
    return this.get('/blocks', { cursor: p.cursor, limit: p.limit }, signal);
  }
  block(height: number, signal?: AbortSignal): Promise<BlockSummary & { txs: TxSummary[] }> {
    return this.get(`/blocks/${height}`, undefined, signal);
  }
  tx(hash: string, signal?: AbortSignal): Promise<TxDetail | null> {
    return this.getOrNull(`/txs/${enc(hash)}`, undefined, signal);
  }
  txs(p: PageQuery & { address?: Address } = {}, signal?: AbortSignal): Promise<Page<TxSummary>> {
    return this.get('/txs', { address: p.address, cursor: p.cursor, limit: p.limit }, signal);
  }
  validators(signal?: AbortSignal): Promise<ValidatorInfo[]> {
    return this.get('/validators', undefined, signal);
  }

  // ---------------------------------------------------------------- social (auth for writes)
  comments(ta: TokenAddress, p: PageQuery = {}, signal?: AbortSignal): Promise<Page<Comment>> {
    return this.get('/comments', { ta, cursor: p.cursor, limit: p.limit }, signal);
  }
  /** Comments of one address across tokens, newest first (`GET /comments?author=`, P11). */
  commentsByAuthor(
    author: Address,
    p: PageQuery = {},
    signal?: AbortSignal,
  ): Promise<Page<Comment>> {
    return this.get('/comments', { author, cursor: p.cursor, limit: p.limit }, signal);
  }
  postComment(body: {
    ta: TokenAddress;
    body: string;
    imageUrl?: string | null;
    parentId?: string | null;
  }): Promise<Comment> {
    return this.call('/comments', { method: 'POST', body });
  }
  likeComment(id: string): Promise<Comment> {
    return this.call(`/comments/${enc(id)}/like`, { method: 'POST', body: {} });
  }
  deleteComment(id: string): Promise<void> {
    return this.call(`/comments/${enc(id)}`, { method: 'DELETE' });
  }
  profile(addr: Address, signal?: AbortSignal): Promise<Profile> {
    return this.get(`/profiles/${enc(addr)}`, undefined, signal);
  }
  putProfile(body: {
    displayName: string | null;
    bio: string | null;
    avatar: string | null;
  }): Promise<Profile> {
    return this.call('/profiles/me', { method: 'PUT', body });
  }
  watchlist(signal?: AbortSignal): Promise<TokenAddress[]> {
    return this.get('/me/watchlist', undefined, signal);
  }
  putWatchlist(tas: TokenAddress[]): Promise<TokenAddress[]> {
    return this.call('/me/watchlist', { method: 'PUT', body: tas });
  }
  terminalSettings(signal?: AbortSignal): Promise<TerminalSettings> {
    return this.get('/me/settings/terminal', undefined, signal);
  }
  putTerminalSettings(s: TerminalSettings): Promise<TerminalSettings> {
    return this.call('/me/settings/terminal', { method: 'PUT', body: s });
  }
  trackedWallets(signal?: AbortSignal): Promise<TrackedWallet[]> {
    return this.get('/me/tracked-wallets', undefined, signal);
  }
  putTrackedWallets(list: TrackedWallet[]): Promise<TrackedWallet[]> {
    return this.call('/me/tracked-wallets', { method: 'PUT', body: list });
  }
  report(body: {
    kind: ReportKind;
    id: string;
    reason: ReportReason;
    note?: string;
  }): Promise<{ ok: true }> {
    return this.call('/reports', { method: 'POST', body });
  }

  /**
   * POST /media (multipart, field `file`, 02 §7). Not retried. `kind: 'banner'` keeps up to 1500 px
   * on the long side (token profile banners); the default `image` keeps 1024 px.
   */
  async uploadMedia(
    file: Blob,
    filename = 'upload',
    kind: MediaKind = 'image',
  ): Promise<MediaUpload> {
    const form = new FormData();
    if (kind !== 'image') form.append('kind', kind);
    form.append('file', file, filename);
    const doFetch =
      this.http.fetch ?? ((i: string, init?: RequestInit) => globalThis.fetch(i, init));
    const res = await doFetch(`${this.baseUrl}/media`, {
      method: 'POST',
      body: form,
      credentials: this.http.credentials,
    });
    const body = (await res.json().catch(() => null)) as
      MediaUpload | { error?: { code?: string; message?: string } } | null;
    if (!res.ok) {
      const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(
        res.status,
        err?.code ?? 'BAD_REQUEST',
        err?.message ?? `upload failed with HTTP ${res.status}`,
      );
    }
    return body as MediaUpload;
  }

  // ---------------------------------------------------------------- auth (02 §6)
  authNonce(address: Address): Promise<{ nonce: string; message: string }> {
    return this.call('/auth/nonce', { method: 'POST', body: { address } });
  }
  authVerify(req: {
    address: Address;
    pubKey: string;
    signatureBase64: string;
    nonce: string;
  }): Promise<Session> {
    return this.call('/auth/verify', { method: 'POST', body: req });
  }
  /** The current session, or null when signed out. */
  async authMe(signal?: AbortSignal): Promise<Session | null> {
    try {
      return await this.get<Session>('/auth/me', undefined, signal);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 404)) return null;
      throw e;
    }
  }
  authLogout(): Promise<void> {
    return this.call('/auth/logout', { method: 'POST', body: {} });
  }
  /** Where to send the browser to link X (needs a session). */
  xLinkUrl(): string {
    return `${this.baseUrl}/auth/x/start`;
  }
}
