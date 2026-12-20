/**
 * Row → DTO mappers (02 §2). Rows come from `queries.ts`; numeric columns arrive as strings,
 * int8 as numbers, timestamptz as Date. Every user-provided string (token names, descriptions,
 * NFT metadata, name records) is cleaned of control, bidi and zero-width characters here once more,
 * even though the chain and the indexer already validated it.
 */
import type * as T from '@degen/types';
import { cleanText } from '@degen/sdk/core';
import { ms } from './db.ts';
import { pct, quoteDec, type CandleAcc } from './calc.ts';

const clean = (s: string | null | undefined, max?: number): string | null => {
  if (s === null || s === undefined) return null;
  const v = cleanText(s, max);
  return v === '' ? null : v;
};

/** Keeps line breaks (descriptions, bios): cleans each line. */
export const cleanMultiline = (s: string | null | undefined, max: number): string | null => {
  if (s === null || s === undefined) return null;
  const v = s
    .split('\n')
    .map((l) => cleanText(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
  return v === '' ? null : v;
};

/** numeric → Dec (02 §1.2): no exponent, ≤ 18 fraction digits, no trailing zeros. */
export function normDec(v: string): string {
  const neg = v.startsWith('-');
  const [i = '0', f = ''] = (neg ? v.slice(1) : v).split('.');
  const frac = f.slice(0, 18).replace(/0+$/, '');
  const int = i.replace(/^0+(?=\d)/, '') || '0';
  const zero = int === '0' && frac === '';
  return `${neg && !zero ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}

/** numeric amount → integer string (drops any fraction, never negative zero). */
export function normAmount(v: string | number | bigint | null | undefined): string {
  if (v === null || v === undefined) return '0';
  const s = String(v);
  const raw = s.split('.')[0] ?? '0';
  const neg = raw.startsWith('-');
  const digits = (neg ? raw.slice(1) : raw).replace(/^0+(?=\d)/, '') || '0';
  return neg && digits !== '0' ? `-${digits}` : digits;
}

// ------------------------------------------------------------------ tokens

export interface TokenRow {
  ta: string;
  denom: string;
  symbol: string;
  name: string;
  decimals: number;
  description: string | null;
  image: string | null;
  image_sha256: string | null;
  socials: Record<string, string> | null;
  creator: string | null;
  creator_name: string | null;
  origin: T.Token['origin'];
  origin_chain: string | null;
  origin_address: string | null;
  total_supply: string;
  created_height: number;
  created_at: Date;
  status: T.Token['status'];
  hidden: boolean;
  verified: boolean;
  /** visible comments (02 §2, P11); absent in rows that do not come from tokenSelect */
  replies?: number;
  /** distinct reporters with an open 'nsfw' report (02 §2, P11) */
  nsfw_reports?: number;
  stats_data: T.TokenStats | null;
  // curve columns (left join), used when stats are not computed yet
  c_progress_bps: number | null;
  c_v_quote: string | null;
  c_v_token: string | null;
  c_r_quote: string | null;
  c_r_token: string | null;
  c_complete: boolean | null;
  c_graduated_pool_id: number | null;
  c_graduated_at: Date | null;
  c_creator_fees: string | null;
}

const SOCIAL_KEYS = ['x', 'telegram', 'website'] as const;

export function socialsOf(raw: Record<string, unknown> | null | undefined): T.Token['socials'] {
  const out: T.Token['socials'] = {};
  for (const k of SOCIAL_KEYS) {
    const v = raw?.[k];
    if (typeof v === 'string' && /^https:\/\/[\x21-\x7e]+$/.test(v) && v.length <= 256) out[k] = v;
  }
  return out;
}

export function tokenFromRow(r: TokenRow): T.Token {
  return {
    ta: r.ta,
    denom: r.denom,
    symbol: clean(r.symbol, 10) ?? '',
    name: clean(r.name, 64) ?? '',
    decimals: r.decimals,
    image: r.image,
    imageSha256: r.image_sha256,
    description: cleanMultiline(r.description, 1000),
    socials: socialsOf(r.socials),
    creator: r.creator,
    creatorName: r.creator_name,
    origin: r.origin,
    originChain: r.origin_chain,
    originAddress: r.origin_address,
    totalSupply: normAmount(r.total_supply),
    createdAt: r.created_at.getTime(),
    createdHeight: r.created_height,
    status: r.status,
    hidden: r.hidden,
    verified: r.verified,
    replies: r.replies ?? 0,
    nsfwReports: r.nsfw_reports ?? 0,
  };
}

export function curveFromRow(r: TokenRow): T.CurveState | null {
  if (r.c_v_quote === null) return null;
  return {
    progressBps: r.c_progress_bps ?? 0,
    vQuote: normAmount(r.c_v_quote),
    vToken: normAmount(r.c_v_token),
    rQuote: normAmount(r.c_r_quote),
    rToken: normAmount(r.c_r_token),
    complete: r.c_complete ?? false,
    graduatedPoolId: r.c_graduated_pool_id,
    graduatedAt: ms(r.c_graduated_at),
    creatorFeesAccrued: normAmount(r.c_creator_fees),
  };
}

const zeroWindows = <V>(v: () => V): Record<T.Window, V> => ({
  m5: v(),
  h1: v(),
  h6: v(),
  h24: v(),
});

/** Stats of a token the stats worker has not seen yet (first second after creation). */
export function emptyStats(ta: string, curve: T.CurveState | null, now = Date.now()): T.TokenStats {
  return {
    ta,
    priceQuote: '0',
    priceUsdSim: null,
    mcapQuote: '0',
    liquidityQuote: curve ? quoteDec(curve.rQuote) : '0',
    holders: 0,
    change: zeroWindows(() => '0'),
    volumeQuote: zeroWindows(() => '0'),
    txns: zeroWindows(() => ({ buys: 0, sells: 0 })),
    makers: zeroWindows(() => 0),
    curve,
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
    athPriceQuote: '0',
    updatedAt: now,
  };
}

export function tokenWithStatsFromRow(r: TokenRow): T.TokenWithStats {
  const token = tokenFromRow(r);
  const curve = curveFromRow(r);
  // The curve columns are written in the block transaction, stats up to a second later: prefer them.
  const stats = r.stats_data
    ? { ...r.stats_data, curve: curve ?? r.stats_data.curve }
    : emptyStats(r.ta, curve);
  return { ...token, stats };
}

// ------------------------------------------------------------------ trades, candles

export interface TradeRow {
  id: string;
  height: number;
  tx_index: number;
  event_index: number;
  tx_hash: string;
  ts: Date;
  ta: string;
  venue: T.Trade['venue'];
  pool_id: number | null;
  side: T.Trade['side'];
  trader: string;
  trader_name: string | null;
  token_amount: string;
  quote_amount: string;
  price: string;
  mcap: string;
  app: T.AppId | null;
  tags: T.Trade['tags'];
}

export function tradeFromRow(r: TradeRow): T.Trade {
  return {
    id: r.id,
    height: r.height,
    txHash: r.tx_hash,
    ts: r.ts.getTime(),
    ta: r.ta,
    venue: r.venue,
    poolId: r.pool_id,
    side: r.side,
    trader: r.trader,
    traderName: r.trader_name,
    tokenAmount: normAmount(r.token_amount),
    quoteAmount: normAmount(r.quote_amount),
    priceQuote: normDec(r.price),
    mcapQuote: normDec(r.mcap),
    app: r.app,
    tags: r.tags,
  };
}

export interface CandleRow {
  t: Date;
  o: string;
  h: string;
  l: string;
  c: string;
  v: string;
  n: number;
}

export const candleFromRow = (r: CandleRow): T.Candle => ({
  t: r.t.getTime(),
  o: normDec(r.o),
  h: normDec(r.h),
  l: normDec(r.l),
  c: normDec(r.c),
  v: normDec(r.v),
  n: r.n,
});

/** In-memory / Redis candle (1s, 15s, block fold) → Candle DTO. */
export const candleAccDto = (c: CandleAcc): T.Candle => ({
  t: c.t,
  o: normDec(c.o),
  h: normDec(c.h),
  l: normDec(c.l),
  c: normDec(c.c),
  v: normDec(c.v),
  n: c.n,
});

// ------------------------------------------------------------------ pools

export interface PoolRow {
  id: number;
  denom0: string;
  denom1: string;
  reserve0: string;
  reserve1: string;
  fee_bps: number;
  lp_denom: string;
  total_shares: string;
  source: T.Pool['source'];
  creator: string;
  created_at: Date;
  stats_data: T.Pool['stats'] | null;
}

export function poolFromRow(r: PoolRow): T.Pool {
  return {
    id: r.id,
    denom0: r.denom0,
    denom1: r.denom1,
    reserve0: normAmount(r.reserve0),
    reserve1: normAmount(r.reserve1),
    feeBps: r.fee_bps,
    lpDenom: r.lp_denom,
    totalShares: normAmount(r.total_shares),
    source: r.source,
    creator: r.creator,
    createdAt: r.created_at.getTime(),
    stats: r.stats_data ?? { tvlQuote: '0', volumeQuote24h: '0', feesQuote24h: '0', aprPct: null },
  };
}

// ------------------------------------------------------------------ activity, explorer

export interface ActivityRow {
  id: string;
  height: number;
  tx_hash: string;
  ts: Date;
  kind: T.ActivityKind;
  summary: string;
  amounts: T.Activity['amounts'];
  counterparty: string | null;
  app: T.AppId | null;
  success: boolean;
}

export const activityFromRow = (r: ActivityRow): T.Activity => ({
  id: r.id,
  height: r.height,
  txHash: r.tx_hash,
  ts: r.ts.getTime(),
  kind: r.kind,
  summary: cleanText(r.summary, 300),
  amounts: r.amounts,
  counterparty: r.counterparty,
  app: r.app,
  success: r.success,
});

export interface BlockRow {
  height: number;
  hash: string;
  time: Date;
  proposer: string;
  proposer_operator: string | null;
  proposer_moniker: string | null;
  tx_count: number;
  gas_used: number;
}

export const blockFromRow = (r: BlockRow): T.BlockSummary => ({
  height: r.height,
  hash: r.hash,
  time: r.time.getTime(),
  proposer: r.proposer_operator ?? r.proposer,
  proposerMoniker: clean(r.proposer_moniker, 70),
  txCount: r.tx_count,
  gasUsed: r.gas_used,
});

export interface TxRow {
  hash: string;
  height: number;
  time: Date;
  code: number;
  codespace: string | null;
  signer: string;
  fee: string;
  gas_used: number;
  gas_wanted: number;
  memo: string;
  app: T.AppId | null;
  msgs: Array<{ typeUrl: string; summary: string }> | null;
}

export const txFromRow = (r: TxRow): T.TxSummary => ({
  hash: r.hash,
  height: r.height,
  time: r.time.getTime(),
  code: r.code,
  codespace: r.codespace ? r.codespace : null,
  signer: r.signer,
  fee: normAmount(r.fee),
  gasUsed: r.gas_used,
  gasWanted: r.gas_wanted,
  memo: cleanText(r.memo, 512),
  app: r.app,
  msgs: (r.msgs ?? []).map((m) => ({ typeUrl: m.typeUrl, summary: cleanText(m.summary, 300) })),
});

// ------------------------------------------------------------------ NFT

export interface NftActivityRow {
  id: string;
  ts: Date;
  tx_hash: string;
  kind: T.NftActivity['kind'];
  collection: string;
  nft_id: string | null;
  from_addr: string | null;
  to_addr: string | null;
  price: string | null;
}

export const nftActivityFromRow = (r: NftActivityRow): T.NftActivity => ({
  id: r.id,
  ts: r.ts.getTime(),
  txHash: r.tx_hash,
  kind: r.kind,
  collection: r.collection,
  nftId: r.nft_id,
  from: r.from_addr,
  to: r.to_addr,
  price: r.price === null ? null : normAmount(r.price),
});

export interface ListingRow {
  id: number;
  collection: string;
  nft_id: string;
  seller: string;
  price: string;
  expires_at: Date | null;
  created_at: Date;
}

export const listingFromRow = (r: ListingRow): T.Listing => ({
  id: r.id,
  collection: r.collection,
  nftId: r.nft_id,
  seller: r.seller,
  price: normAmount(r.price),
  expiresAt: ms(r.expires_at),
  createdAt: r.created_at.getTime(),
});

export interface OfferRow {
  id: number;
  kind: T.Offer['kind'];
  collection: string;
  nft_id: string | null;
  bidder: string;
  price_per_item: string;
  quantity: number;
  remaining: number;
  expires_at: Date | null;
}

export const offerFromRow = (r: OfferRow): T.Offer => ({
  id: r.id,
  kind: r.kind,
  collection: r.collection,
  nftId: r.nft_id ? r.nft_id : null,
  bidder: r.bidder,
  pricePerItem: normAmount(r.price_per_item),
  quantity: r.quantity,
  remaining: r.remaining,
  expiresAt: ms(r.expires_at),
});

export interface PhaseJson {
  name: string;
  start_time: number;
  end_time: number | null;
  price: string;
  per_wallet_limit: number;
  allowlist: boolean;
}

export interface CollectionRow {
  address: string;
  creator: string;
  creator_name: string | null;
  symbol: string;
  name: string;
  description: string;
  image: string | null;
  royalty_bps: number;
  max_supply: number;
  minted: number;
  transferable: boolean;
  revealed: boolean;
  phases: PhaseJson[];
  phase_minted: number[];
  hidden: boolean;
  verified: boolean;
  stats_data: T.NftCollection['stats'] | null;
  /** creator banner (P15); missing in selects that do not join nft_collection_profiles */
  banner?: string | null;
}

export function activePhaseIndex(phases: PhaseJson[], now: number): number | null {
  const i = phases.findIndex(
    (p) => p.start_time <= now && (p.end_time === null || now < p.end_time),
  );
  return i < 0 ? null : i;
}

export function collectionFromRow(r: CollectionRow, now = Date.now()): T.NftCollection {
  return {
    address: r.address,
    name: clean(r.name, 64) ?? '',
    symbol: clean(r.symbol, 10) ?? '',
    description: cleanMultiline(r.description, 1000) ?? '',
    image: r.image,
    creator: r.creator,
    creatorName: r.creator_name,
    royaltyBps: r.royalty_bps,
    maxSupply: r.max_supply,
    minted: r.minted,
    transferable: r.transferable,
    revealed: r.revealed,
    phases: r.phases.map((p, index) => ({
      index,
      name: clean(p.name, 64) ?? `Phase ${index + 1}`,
      start: p.start_time,
      end: p.end_time,
      price: normAmount(p.price),
      perWalletLimit: p.per_wallet_limit,
      allowlist: p.allowlist,
      minted: r.phase_minted[index] ?? 0,
    })),
    activePhase: r.minted >= r.max_supply ? null : activePhaseIndex(r.phases, now),
    stats: r.stats_data ?? {
      floor: null,
      volume24h: '0',
      volumeAll: '0',
      owners: 0,
      listed: 0,
      sales24h: 0,
      change24hPct: null,
    },
    banner: r.banner ?? null,
    hidden: r.hidden,
    verified: r.verified,
  };
}

export interface NftItemRow {
  collection: string;
  nft_id: string;
  owner: string;
  owner_name: string | null;
  name: string | null;
  image: string | null;
  attributes: Array<{ trait_type: string; value: string }>;
  rarity_rank: number | null;
  last_sale: string | null;
  coll_name: string;
  coll_minted: number;
  listing: ListingRow | null;
  best_offer: OfferRow | null;
  trait_counts: Record<string, number> | null;
}

export function nftItemFromRow(r: NftItemRow): T.NftItem {
  const total = Math.max(1, r.coll_minted);
  return {
    collection: r.collection,
    id: r.nft_id,
    owner: r.owner,
    ownerName: r.owner_name,
    name: clean(r.name, 128) ?? `${clean(r.coll_name, 64) ?? 'NFT'} #${r.nft_id}`,
    image: r.image,
    attributes: (r.attributes ?? []).map((a) => {
      const count = r.trait_counts?.[`${a.trait_type}\u0000${a.value}`] ?? 0;
      return {
        trait_type: clean(a.trait_type, 64) ?? '',
        value: clean(a.value, 128) ?? '',
        pct: pct(BigInt(count), BigInt(total), 2),
      };
    }),
    rarityRank: r.rarity_rank,
    listing: r.listing
      ? listingFromRow({
          ...r.listing,
          expires_at: r.listing.expires_at ? new Date(r.listing.expires_at) : null,
          created_at: new Date(r.listing.created_at),
        })
      : null,
    bestOffer: r.best_offer
      ? offerFromRow({
          ...r.best_offer,
          expires_at: r.best_offer.expires_at ? new Date(r.best_offer.expires_at) : null,
        })
      : null,
    lastSale: r.last_sale === null ? null : normAmount(r.last_sale),
  };
}

// ------------------------------------------------------------------ names

export interface NameRow {
  name: string;
  owner: string;
  expires_at: Date;
  records: Record<string, string>;
  primary_for: string | null;
}

export function nameFromRow(r: NameRow, gracePeriodMs: number, now = Date.now()): T.NameRecord {
  const exp = r.expires_at.getTime();
  const records: T.NameRecord['records'] = {};
  for (const k of ['avatar', 'x', 'telegram', 'website', 'text'] as const) {
    const v = r.records?.[k];
    if (typeof v === 'string' && v !== '') {
      const c = k === 'text' ? cleanMultiline(v, 256) : clean(v, 512);
      if (c) records[k] = c;
    }
  }
  return {
    name: r.name,
    owner: r.owner,
    expiresAt: exp,
    inGrace: now >= exp && now < exp + gracePeriodMs,
    primaryFor: now < exp ? r.primary_for : null,
    records,
  };
}
