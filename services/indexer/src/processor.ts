/**
 * Block processor: one DB transaction per block (P06 §1). Order inside a block: the block row,
 * every tx in order (tx rows, raw events, balances from coin_spent/coin_received, first funders,
 * module events → tokens, curves, pools, trades, NFT, names, positions, activity), then
 * finalize_block_events (mint, distribution, EndBlocker expiries), then bulk writes and the cursor.
 *
 * No reorgs (instant finality): a block is processed exactly once. Idempotency comes from the
 * cursor living in the same transaction plus primary keys on (height, tx_index, event_index).
 */
import { DENOM, bridgeChain } from '@degen/config';
import type { AppId } from '@degen/types';
import { decodeMsg, type DecodeContext } from '@degen/sdk/decode';
import { formatAmount } from '@degen/sdk/amount';
import { parseMemo } from '@degen/sdk/core';
import { addressKind, shorten } from '@degen/sdk/address';
import {
  DB_TIMEFRAMES,
  SHORT_TIMEFRAMES,
  MODULE_ADDRESS,
  applyBuy,
  applySell,
  applyTransfer,
  ammTrade,
  bucketStart,
  curveTrade,
  emptyPosition,
  foldCandle,
  isModuleAddress,
  maxDec,
  parseCoins,
  quoteDec,
  typedAttrs,
  valueOf,
  type CandleAcc,
  type PositionState,
  type Sql,
  type Tf,
  type TxSql,
} from '@degen/service-shared';
import type { Ev, ParsedBlock, ParsedTx } from './block.ts';
import { type Caches, WorkingSet, type PoolInfo, type TokenInfo } from './state.ts';
import { handleNamesEvent, handleNftEvent, type NftOutput } from './nft.ts';

const QUOTE = DENOM.base;

type F = Record<string, unknown>;
const S = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const B = (v: unknown): bigint => {
  const s = S(v);
  return /^-?\d+$/.test(s) ? BigInt(s) : 0n;
};
const N = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const enumTail = (v: unknown, prefix: string): string => S(v).replace(prefix, '').toLowerCase();

const ORIGINS: Record<string, string> = {
  ORIGIN_NATIVE: 'native',
  ORIGIN_LAUNCHPAD: 'launchpad',
  ORIGIN_STANDARD: 'standard',
  ORIGIN_BRIDGE: 'bridge',
  ORIGIN_IBC: 'ibc',
};

const KIND_BY_MSG: Record<string, string> = {
  '/cosmos.bank.v1beta1.MsgSend': 'send',
  '/cosmos.bank.v1beta1.MsgMultiSend': 'send',
  '/degen.amm.v1.MsgSwapExactIn': 'swap',
  '/degen.amm.v1.MsgSwapExactOut': 'swap',
  '/degen.amm.v1.MsgCreatePool': 'add_liquidity',
  '/degen.amm.v1.MsgAddLiquidity': 'add_liquidity',
  '/degen.amm.v1.MsgRemoveLiquidity': 'remove_liquidity',
  '/degen.launchpad.v1.MsgBuy': 'curve_buy',
  '/degen.launchpad.v1.MsgSell': 'curve_sell',
  '/degen.launchpad.v1.MsgCreate': 'create_token',
  '/degen.token.v1.MsgCreateToken': 'create_token',
  '/degen.launchpad.v1.MsgClaimCreatorFees': 'claim',
  '/degen.nftlaunch.v1.MsgWithdrawProceeds': 'claim',
  '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward': 'claim',
  '/cosmos.distribution.v1beta1.MsgWithdrawValidatorCommission': 'claim',
  '/degen.nftlaunch.v1.MsgMint': 'nft_mint',
  '/degen.nftmarket.v1.MsgBuy': 'nft_buy',
  '/degen.nftmarket.v1.MsgList': 'nft_list',
  '/degen.nftmarket.v1.MsgMakeOffer': 'nft_offer',
  '/degen.nftmarket.v1.MsgMakeCollectionOffer': 'nft_offer',
  '/degen.nftmarket.v1.MsgAcceptOffer': 'nft_sell',
  '/degen.nftmarket.v1.MsgAcceptCollectionOffer': 'nft_sell',
  '/degen.names.v1.MsgRegister': 'name_register',
  '/cosmos.staking.v1beta1.MsgDelegate': 'stake',
  '/cosmos.staking.v1beta1.MsgCreateValidator': 'stake',
  '/cosmos.staking.v1beta1.MsgUndelegate': 'unstake',
  '/degen.bridge.v1.MsgBridgeOut': 'bridge_out',
};

export interface TradeRec {
  id: string;
  height: number;
  txIndex: number;
  eventIndex: number;
  txHash: string;
  ts: Date;
  ta: string;
  venue: 'curve' | 'amm';
  poolId: number | null;
  side: 'buy' | 'sell';
  trader: string;
  tokenAmount: bigint;
  quoteAmount: bigint;
  price: string;
  mcap: string;
  app: AppId | null;
  tags: Set<string>;
}

interface CurveRec {
  ta: string;
  vQuote: bigint;
  vToken: bigint;
  rQuote: bigint;
  rToken: bigint;
  reservedToken: bigint;
  progressBps: number;
  creatorFees: bigint;
  dirty: boolean;
}

interface ActivityRec {
  address: string;
  id: string;
  txIndex: number;
  hash: string;
  kind: string;
  summary: string;
  amounts: Array<{ denom: string; amount: string; dir: 'in' | 'out' }>;
  counterparty: string | null;
  app: AppId | null;
  success: boolean;
}

interface TxRow {
  hash: string;
  idx: number;
  code: number;
  codespace: string | null;
  signer: string;
  fee: string;
  gasUsed: number;
  gasWanted: number;
  memo: string;
  app: AppId | null;
  extras: string;
  log: string;
}

interface SwapRow {
  id: string;
  poolId: number;
  hash: string;
  sender: string;
  denomIn: string;
  amountIn: bigint;
  denomOut: string;
  amountOut: bigint;
  feeAmount: bigint;
  protocolFee: bigint;
}

interface LiquidityRow {
  id: string;
  poolId: number;
  hash: string;
  sender: string;
  kind: 'create' | 'add' | 'remove';
  amount0: bigint;
  amount1: bigint;
  shares: bigint;
}

/** What the ingester publishes after the block commits. */
export interface BlockOutput {
  height: number;
  txs: Array<{ hash: string; height: number; code: number }>;
  tradeIds: string[];
  activity: Array<{ address: string; id: string }>;
  pools: number[];
  nftActivity: string[];
  candles: Array<{ subject: string; tf: Tf; candle: CandleAcc }>;
  shortCandles: Array<{ subject: string; tf: Tf; candle: CandleAcc }>;
  dirtyTokens: string[];
  newTokens: string[];
  dirtyCollections: string[];
  metadataQueued: boolean;
  tradeCount: number;
}

/** Per-block mutable state passed to every handler. */
export class BlockState implements NftOutput {
  readonly ws: WorkingSet;
  readonly trades: TradeRec[] = [];
  readonly curves = new Map<string, CurveRec>();
  readonly changedPools = new Set<number>();
  readonly newTokens = new Set<string>();
  readonly dirtyTokens = new Set<string>();
  readonly dirtyCollections = new Set<string>();
  readonly nftActivity: string[] = [];
  readonly activity: ActivityRec[] = [];
  readonly positions = new Map<
    string,
    {
      address: string;
      ta: string;
      p: PositionState;
      firstAt: Date | null;
      lastAt: Date;
      isNew: boolean;
    }
  >();
  readonly txAddresses = new Map<string, { address: string; idx: number; hash: string }>();
  readonly tokenUpdates = new Map<string, TokenInfo>();
  readonly txRows: TxRow[] = [];
  readonly msgRows: Array<{ hash: string; idx: number; typeUrl: string; summary: string }> = [];
  readonly eventRows: Array<{ txIndex: number; index: number; type: string; attrs: string }> = [];
  readonly signerCounts = new Map<string, number>();
  readonly swapRows: SwapRow[] = [];
  readonly liquidityRows: LiquidityRow[] = [];
  readonly bundlerUpdates = new Map<string, string[]>();
  readonly boostRows: Array<{
    id: string;
    ta: string;
    payer: string;
    amount: bigint;
    hash: string;
  }> = [];
  readonly nftTransfers = new Map<string, string>();
  metadataQueued = false;

  constructor(
    readonly tx: TxSql,
    readonly block: ParsedBlock,
    readonly caches: Caches,
  ) {
    this.ws = new WorkingSet(tx, caches);
  }

  get height(): number {
    return this.block.height;
  }
  get time(): Date {
    return this.block.time;
  }

  token(denom: string): TokenInfo | undefined {
    return this.tokenUpdates.get(denom) ?? this.caches.tokens.get(denom);
  }
  tokenByTa(ta: string): TokenInfo | undefined {
    return this.token(`t/${ta}`);
  }
  pool(id: number): PoolInfo | undefined {
    return this.caches.pools.get(id);
  }

  touch(address: string, t: ParsedTx): void {
    if (!address || address === MODULE_ADDRESS.fee_collector) return;
    this.txAddresses.set(`${address}|${t.idx}`, { address, idx: t.idx, hash: t.hash });
  }

  markCollection(c: string): void {
    this.dirtyCollections.add(c);
  }
  addNftActivity(id: string): void {
    this.nftActivity.push(id);
  }
  dropNftActivity(id: string): void {
    const i = this.nftActivity.indexOf(id);
    if (i >= 0) this.nftActivity.splice(i, 1);
  }
  queueMetadata(): void {
    this.metadataQueued = true;
  }
}

interface TxCtx {
  t: ParsedTx;
  app: AppId | null;
  extras: Record<string, string>;
  /** bank deltas of message events (fees excluded) per address and denom */
  msgDeltas: Map<string, Map<string, bigint>>;
  /** trade ops per `${address}|${ta}` in event order */
  tradeOps: Map<string, Array<{ side: 'buy' | 'sell'; tokens: bigint; quote: bigint }>>;
  /** extra activity roles: address → kind (nft_sell, nft_buy, bridge_in, graduated) */
  roles: Map<
    string,
    {
      kind: string;
      counterparty: string | null;
      summary?: string | undefined;
      /** amounts of the row when bank deltas cannot carry them (end-blocker mints) */
      amounts?: ActivityRec['amounts'] | undefined;
    }
  >;
  /** last transfer sender seen per recipient */
  senders: Map<string, string>;
  graduations: Array<{ creator: string; summary: string }>;
}

export class BlockProcessor {
  constructor(
    private readonly sql: Sql,
    readonly caches: Caches,
  ) {}

  async process(block: ParsedBlock, opts: { backfill: boolean }): Promise<BlockOutput> {
    if (!this.caches.loaded) await this.caches.load(this.sql);
    let out: BlockOutput | null = null;
    let st: BlockState | null = null;
    try {
      await this.sql.begin(async (tx) => {
        // Losing the last few commits on a crash is safe: the cursor is in the same transaction.
        if (opts.backfill) await tx`set local synchronous_commit = off`;
        st = new BlockState(tx, block, this.caches);
        await this.ensurePartitions(tx, block);
        await this.prefetch(st);
        for (const t of block.txs) await this.processTx(st, t);
        await this.processFinalize(st);
        this.tagBundlers(st);
        out = await this.flush(st);
        await tx`update indexer_state set height = ${block.height}, updated_at = now()`;
      });
    } catch (e) {
      // Caches may hold values of the rolled back block: reload them.
      this.caches.invalidate();
      throw e;
    }
    const done = st as unknown as BlockState;
    done.ws.commit();
    for (const [denom, info] of done.tokenUpdates) this.caches.tokens.set(denom, info);
    return out as unknown as BlockOutput;
  }

  private async ensurePartitions(tx: TxSql, block: ParsedBlock): Promise<void> {
    const ev = `e:${Math.floor(block.height / 100_000)}`;
    if (!this.caches.partitions.has(ev)) {
      await tx`select ensure_events_partition(${block.height}::bigint)`;
      this.caches.partitions.add(ev);
    }
    const d = block.time;
    const tr = `t:${d.getUTCFullYear()}-${d.getUTCMonth()}`;
    if (!this.caches.partitions.has(tr)) {
      await tx`select ensure_trades_partition(${d}::timestamptz)`;
      this.caches.partitions.add(tr);
    }
  }

  /** Loads balances and meta of every address the block's bank events touch, in two queries. */
  private async prefetch(st: BlockState): Promise<void> {
    const pairs: Array<[string, string]> = [];
    const addrs: string[] = [];
    const scan = (events: Ev[]) => {
      for (const e of events) {
        if (e.type === 'coin_spent' || e.type === 'coin_received') {
          const a = e.attrs.spender ?? e.attrs.receiver;
          if (!a) continue;
          for (const c of parseCoins(e.attrs.amount)) pairs.push([a, c.denom]);
          if (e.type === 'coin_received') addrs.push(a);
        }
      }
    };
    for (const t of st.block.txs) {
      scan(t.events);
      if (t.signer) addrs.push(t.signer);
    }
    scan(st.block.finalize);
    await st.ws.prefetch(pairs, addrs);
  }

  // ------------------------------------------------------------------ transactions

  private decodeCtx(st: BlockState): DecodeContext {
    return {
      token: (denom) => {
        const t = st.token(denom);
        return t ? { symbol: t.symbol, decimals: t.decimals } : undefined;
      },
    };
  }

  private async processTx(st: BlockState, t: ParsedTx): Promise<void> {
    const memo = parseMemo(t.memo);
    const ctx: TxCtx = {
      t,
      app: memo.app,
      extras: memo.extras,
      msgDeltas: new Map(),
      tradeOps: new Map(),
      roles: new Map(),
      senders: new Map(),
      graduations: [],
    };
    const dctx = this.decodeCtx(st);
    const decoded = t.msgs.map((m) => decodeMsg({ typeUrl: m.typeUrl, value: m.value }, dctx));
    st.txRows.push({
      hash: t.hash,
      idx: t.idx,
      code: t.code,
      codespace: t.codespace || null,
      signer: t.signer,
      fee: t.fee.toString(),
      gasUsed: t.gasUsed,
      gasWanted: t.gasWanted,
      memo: t.memo,
      app: memo.app,
      extras: JSON.stringify(memo.extras),
      log: t.code === 0 ? '' : t.log.slice(0, 4000),
    });
    decoded.forEach((d, i) =>
      st.msgRows.push({ hash: t.hash, idx: i, typeUrl: d.typeUrl, summary: d.summary }),
    );
    if (t.signer) {
      await st.ws.see(t.signer, null);
      st.signerCounts.set(t.signer, (st.signerCounts.get(t.signer) ?? 0) + 1);
      st.touch(t.signer, t);
    }
    for (const ev of t.events) {
      st.eventRows.push({ txIndex: t.idx, index: ev.index, type: ev.type, attrs: rawAttrs(ev) });
      await this.handleEvent(st, ctx, ev);
    }
    if (t.code === 0) {
      await this.applyPositions(st, ctx);
      this.detectBoost(st, ctx);
    }
    this.buildActivity(
      st,
      ctx,
      decoded.map((d) => d.summary),
    );
  }

  private async processFinalize(st: BlockState): Promise<void> {
    const pseudo: ParsedTx = {
      hash: '',
      idx: -1,
      code: 0,
      codespace: '',
      log: '',
      gasUsed: 0,
      gasWanted: 0,
      memo: '',
      fee: 0n,
      signer: '',
      msgs: [],
      events: st.block.finalize,
    };
    const ctx: TxCtx = {
      t: pseudo,
      app: null,
      extras: {},
      msgDeltas: new Map(),
      tradeOps: new Map(),
      roles: new Map(),
      senders: new Map(),
      graduations: [],
    };
    for (const ev of st.block.finalize) {
      st.eventRows.push({ txIndex: -1, index: ev.index, type: ev.type, attrs: rawAttrs(ev) });
      await this.handleEvent(st, ctx, ev);
    }
    // Block-level activity: x/bridge mints queued deposits in its end blocker (01 §12). The rows
    // have no transaction (txHash ''), and sort after every transaction of the block.
    if (ctx.roles.size > 0) {
      pseudo.idx = st.block.txs.length;
      this.buildActivity(st, ctx, []);
    }
  }

  // ------------------------------------------------------------------ events

  private async handleEvent(st: BlockState, ctx: TxCtx, ev: Ev): Promise<void> {
    const t = ctx.t;
    switch (ev.type) {
      case 'coin_spent':
      case 'coin_received': {
        const addr = ev.attrs.spender ?? ev.attrs.receiver;
        if (!addr) return;
        const sign = ev.type === 'coin_spent' ? -1n : 1n;
        for (const c of parseCoins(ev.attrs.amount)) {
          await st.ws.add(addr, c.denom, sign * c.amount);
          if (c.denom.startsWith('t/')) {
            const tok = st.token(c.denom);
            if (tok) st.dirtyTokens.add(tok.ta);
          }
          if (ev.msgIndex !== null && t.idx >= 0) {
            const m = ctx.msgDeltas.get(addr) ?? new Map<string, bigint>();
            m.set(c.denom, (m.get(c.denom) ?? 0n) + sign * c.amount);
            ctx.msgDeltas.set(addr, m);
          }
        }
        if (ev.type === 'coin_received') await st.ws.see(addr, null);
        if (t.idx >= 0) st.touch(addr, t);
        return;
      }
      case 'transfer': {
        const to = ev.attrs.recipient;
        const from = ev.attrs.sender ?? t.signer;
        if (!to) return;
        // First funder: the first transfer an address ever receives (before coin_received
        // registered it, events are ordered coin_spent → coin_received → transfer, so look at
        // the working set's "new" list).
        const fresh = st.ws.newMeta.get(to);
        if (fresh && fresh.firstFunder === null && from && from !== to && !isModuleAddress(to)) {
          fresh.firstFunder = from;
          st.ws.meta.set(to, fresh);
        }
        if (from) ctx.senders.set(to, from);
        return;
      }
    }
    if (!ev.type.startsWith('degen.') && !ev.type.startsWith('cosmos.nft.')) return;
    const f = typedAttrs(ev.attrs) as F;
    switch (ev.type) {
      case 'degen.token.v1.EventTokenCreated':
        return this.onTokenCreated(st, f);
      case 'degen.token.v1.EventMetadataUpdated':
        return this.onMetadataUpdated(st, f);
      case 'degen.token.v1.EventAdminRenounced':
        return this.onAdminRenounced(st, f);
      case 'degen.token.v1.EventTokenMinted':
      case 'degen.token.v1.EventTokenBurned':
        return this.onSupplyChanged(st, f);
      case 'degen.launchpad.v1.EventCurveCreated':
        return this.onCurveCreated(st, f);
      case 'degen.launchpad.v1.EventCurveTrade':
        return this.onCurveTrade(st, ctx, ev, f);
      case 'degen.launchpad.v1.EventGraduated':
        return this.onGraduated(st, ctx, f);
      case 'degen.launchpad.v1.EventCreatorFeesClaimed': {
        const c = await this.curve(st, S(f.ta));
        if (c) {
          c.creatorFees = 0n;
          c.dirty = true;
        }
        return;
      }
      case 'degen.amm.v1.EventPoolCreated':
        return this.onPoolCreated(st, ctx, ev, f);
      case 'degen.amm.v1.EventLiquidityAdded':
      case 'degen.amm.v1.EventLiquidityRemoved':
        return this.onLiquidity(st, ctx, ev, f);
      case 'degen.amm.v1.EventSwap':
        return this.onSwap(st, ctx, ev, f);
      case 'degen.bridge.v1.EventInboundMinted': {
        const r = S(f.recipient);
        if (!r) return;
        const denom = S(f.denom);
        const amount = BigInt(S(f.amount) || '0');
        const tok = st.token(denom);
        const from = bridgeChain(S(f.chain))?.name ?? S(f.chain);
        ctx.roles.set(r, {
          kind: 'bridge_in',
          counterparty: null,
          summary: `Bridged ${formatAmount(amount, tok?.decimals ?? 0)} ${tok?.symbol ?? denom} in from ${from}`,
          amounts: [{ denom, amount: amount.toString(), dir: 'in' }],
        });
        return;
      }
    }
    if (ev.type.startsWith('degen.names.v1.')) {
      await handleNamesEvent(st, ev, f, t);
      return;
    }
    const roles = await handleNftEvent(st, ev, f, t);
    for (const r of roles)
      ctx.roles.set(r.address, { kind: r.kind, counterparty: r.counterparty, summary: r.summary });
  }

  // ------------------------------------------------------------------ x/token

  private async onTokenCreated(st: BlockState, f: F): Promise<void> {
    const ta = S(f.ta);
    const denom = S(f.denom) || `t/${ta}`;
    const md = (f.metadata ?? {}) as F;
    const origin = ORIGINS[S(f.origin)] ?? 'standard';
    const info: TokenInfo = {
      ta,
      denom,
      symbol: S(f.symbol),
      decimals: N(f.decimals),
      creator: S(f.creator) || null,
      origin,
      createdHeight: st.height,
      totalSupply: B(f.total_supply),
      bundlers: [],
    };
    st.tokenUpdates.set(denom, info);
    st.newTokens.add(ta);
    st.dirtyTokens.add(ta);
    await st.tx`
      insert into tokens (ta, denom, symbol, name, decimals, description, image, image_sha256, socials, creator,
        origin, origin_chain, origin_address, metadata_admin, mint_admin, total_supply, created_height, created_at, status)
      values (${ta}, ${denom}, ${info.symbol}, ${S(f.name)}, ${info.decimals}, ${S(md.description) || null},
        ${S(md.image_uri) || null}, ${S(md.image_sha256) || null}, ${JSON.stringify(socials(md))}::text::jsonb, ${info.creator},
        ${origin}, ${S(f.origin_chain) || null}, ${S(f.origin_address) || null}, ${S(f.metadata_admin) || null},
        ${S(f.mint_admin) || null}, ${info.totalSupply.toString()}, ${st.height}, ${st.time},
        ${origin === 'launchpad' ? 'curve' : 'none'})
      on conflict (ta) do nothing`;
    await this.referenceMedia(st, S(md.image_sha256));
  }

  private async onMetadataUpdated(st: BlockState, f: F): Promise<void> {
    const md = (f.metadata ?? {}) as F;
    const ta = S(f.ta);
    await st.tx`update tokens set description = ${S(md.description) || null}, image = ${S(md.image_uri) || null},
      image_sha256 = ${S(md.image_sha256) || null}, socials = ${JSON.stringify(socials(md))}::text::jsonb where ta = ${ta}`;
    st.dirtyTokens.add(ta);
    await this.referenceMedia(st, S(md.image_sha256));
  }

  private async onAdminRenounced(st: BlockState, f: F): Promise<void> {
    const kind = S(f.kind);
    if (/MINT/i.test(kind)) await st.tx`update tokens set mint_admin = null where ta = ${S(f.ta)}`;
    else await st.tx`update tokens set metadata_admin = null where ta = ${S(f.ta)}`;
  }

  private async onSupplyChanged(st: BlockState, f: F): Promise<void> {
    const ta = S(f.ta);
    const denom = S(f.denom) || `t/${ta}`;
    const cur = st.token(denom);
    const supply = B(f.total_supply);
    if (cur) st.tokenUpdates.set(denom, { ...cur, totalSupply: supply });
    await st.tx`update tokens set total_supply = ${supply.toString()} where ta = ${ta}`;
    st.dirtyTokens.add(ta);
  }

  private async referenceMedia(st: BlockState, sha: string): Promise<void> {
    if (/^[0-9a-f]{64}$/.test(sha))
      await st.tx`update media set referenced_at = now() where sha256 = ${sha} and referenced_at is null`;
  }

  // ------------------------------------------------------------------ x/launchpad

  private async curve(st: BlockState, ta: string): Promise<CurveRec | null> {
    const c = st.curves.get(ta);
    if (c) return c;
    const [row] = await st.tx<
      Array<{
        v_quote: string;
        v_token: string;
        r_quote: string;
        r_token: string;
        reserved_token: string;
        progress_bps: number;
        creator_fees_accrued: string;
      }>
    >`select v_quote, v_token, r_quote, r_token, reserved_token, progress_bps, creator_fees_accrued from curves where ta = ${ta}`;
    if (!row) return null;
    const rec: CurveRec = {
      ta,
      vQuote: BigInt(row.v_quote),
      vToken: BigInt(row.v_token),
      rQuote: BigInt(row.r_quote),
      rToken: BigInt(row.r_token),
      reservedToken: BigInt(row.reserved_token),
      progressBps: row.progress_bps,
      creatorFees: BigInt(row.creator_fees_accrued),
      dirty: false,
    };
    st.curves.set(ta, rec);
    return rec;
  }

  private async onCurveCreated(st: BlockState, f: F): Promise<void> {
    const ta = S(f.ta);
    await st.tx`
      insert into curves (ta, denom, creator, v_quote, v_token, r_quote, r_token, reserved_token, initial_real_token, created_height)
      values (${ta}, ${S(f.denom) || `t/${ta}`}, ${S(f.creator)}, ${B(f.v_quote).toString()}, ${B(f.v_token).toString()}, 0,
        ${B(f.r_token).toString()}, ${B(f.reserved_token).toString()}, ${B(f.r_token).toString()}, ${st.height})
      on conflict (ta) do nothing`;
    await st.tx`update tokens set status = 'curve' where ta = ${ta}`;
    st.dirtyTokens.add(ta);
  }

  private async onCurveTrade(st: BlockState, ctx: TxCtx, ev: Ev, f: F): Promise<void> {
    const ta = S(f.ta);
    const tok = st.tokenByTa(ta);
    const c = await this.curve(st, ta);
    if (!tok || !c) return;
    c.vQuote = B(f.v_quote);
    c.vToken = B(f.v_token);
    c.rQuote = B(f.r_quote);
    c.rToken = B(f.r_token);
    c.progressBps = N(f.progress_bps);
    c.creatorFees += B(f.fee_creator);
    c.dirty = true;
    const side = enumTail(f.side, 'TRADE_SIDE_') === 'sell' ? 'sell' : 'buy';
    const tr = curveTrade(
      {
        side,
        tokenAmount: B(f.token_amount),
        quoteGross: B(f.quote_gross),
        quoteNet: B(f.quote_net),
      },
      tok.decimals,
    );
    await this.addTrade(st, ctx, ev, tok, {
      venue: 'curve',
      poolId: null,
      trader: S(f.trader),
      ...tr,
    });
  }

  private async onGraduated(st: BlockState, ctx: TxCtx, f: F): Promise<void> {
    const ta = S(f.ta);
    const c = await this.curve(st, ta);
    if (c) {
      c.rQuote = 0n;
      c.reservedToken = 0n;
      c.dirty = true;
    }
    const poolId = N(f.pool_id);
    await st.tx`update curves set complete = true, graduated_pool_id = ${poolId}, graduated_at = ${st.time},
      graduated_height = ${st.height} where ta = ${ta}`;
    await st.tx`update tokens set status = 'graduated' where ta = ${ta}`;
    st.dirtyTokens.add(ta);
    const tok = st.tokenByTa(ta);
    if (tok?.creator)
      ctx.graduations.push({
        creator: tok.creator,
        summary: `${tok.symbol} graduated to pool #${poolId}`,
      });
  }

  // ------------------------------------------------------------------ x/amm

  private async onPoolCreated(st: BlockState, ctx: TxCtx, ev: Ev, f: F): Promise<void> {
    const id = N(f.pool_id);
    const shares = B(f.shares);
    const source = enumTail(f.source, 'POOL_SOURCE_') === 'graduation' ? 'graduation' : 'user';
    const reserve0 = B(f.reserve0);
    const reserve1 = B(f.reserve1);
    // Pool total = creator shares + MINIMUM_LIQUIDITY locked in `burn` (01 §7).
    const total = shares + 1000n;
    const info: PoolInfo = {
      id,
      denom0: S(f.denom0),
      denom1: S(f.denom1),
      reserve0,
      reserve1,
      totalShares: total,
      feeBps: N(f.fee_bps),
    };
    this.caches.pools.set(id, info);
    st.changedPools.add(id);
    await st.tx`
      insert into pools (id, denom0, denom1, reserve0, reserve1, fee_bps, lp_denom, total_shares, source, creator, created_height, created_at)
      values (${id}, ${info.denom0}, ${info.denom1}, ${reserve0.toString()}, ${reserve1.toString()}, ${info.feeBps},
        ${S(f.lp_denom) || `amm/${id}`}, ${total.toString()}, ${source}, ${S(f.creator)}, ${st.height}, ${st.time})
      on conflict (id) do nothing`;
    st.liquidityRows.push({
      id: evId(st, ctx.t, ev),
      poolId: id,
      hash: ctx.t.hash,
      sender: S(f.creator),
      kind: 'create',
      amount0: reserve0,
      amount1: reserve1,
      shares,
    });
    for (const d of [info.denom0, info.denom1]) {
      const tok = st.token(d);
      if (!tok) continue;
      st.dirtyTokens.add(tok.ta);
      if (tok.origin !== 'launchpad')
        await st.tx`update tokens set status = 'amm' where ta = ${tok.ta} and status = 'none'`;
    }
  }

  private async onLiquidity(st: BlockState, ctx: TxCtx, ev: Ev, f: F): Promise<void> {
    const id = N(f.pool_id);
    const p = this.caches.pools.get(id);
    if (!p) return;
    const add = ev.type.endsWith('Added');
    const shares = B(f.shares);
    p.reserve0 = B(f.reserve0);
    p.reserve1 = B(f.reserve1);
    p.totalShares = add ? p.totalShares + shares : p.totalShares - shares;
    st.changedPools.add(id);
    st.liquidityRows.push({
      id: evId(st, ctx.t, ev),
      poolId: id,
      hash: ctx.t.hash,
      sender: S(f.sender),
      kind: add ? 'add' : 'remove',
      amount0: B(f.amount0),
      amount1: B(f.amount1),
      shares,
    });
  }

  private async onSwap(st: BlockState, ctx: TxCtx, ev: Ev, f: F): Promise<void> {
    const id = N(f.pool_id);
    const p = this.caches.pools.get(id);
    if (p) {
      p.reserve0 = B(f.reserve0);
      p.reserve1 = B(f.reserve1);
      st.changedPools.add(id);
    }
    const hop = {
      denomIn: S(f.denom_in),
      amountIn: B(f.amount_in),
      denomOut: S(f.denom_out),
      amountOut: B(f.amount_out),
      feeAmount: B(f.fee_amount),
    };
    st.swapRows.push({
      id: evId(st, ctx.t, ev),
      poolId: id,
      hash: ctx.t.hash,
      sender: S(f.sender),
      ...hop,
      protocolFee: B(f.protocol_fee),
    });
    const tr = ammTrade(hop, QUOTE, (d) => st.token(d)?.decimals ?? null);
    if (!tr) return;
    const tok = st.token(tr.denom);
    if (!tok) return;
    await this.addTrade(st, ctx, ev, tok, {
      venue: 'amm',
      poolId: id,
      trader: S(f.sender),
      side: tr.side,
      tokenAmount: tr.tokenAmount,
      quoteAmount: tr.quoteAmount,
      price: tr.price,
    });
  }

  // ------------------------------------------------------------------ trades, positions

  private async addTrade(
    st: BlockState,
    ctx: TxCtx,
    ev: Ev,
    tok: TokenInfo,
    tr: {
      venue: 'curve' | 'amm';
      poolId: number | null;
      trader: string;
      side: 'buy' | 'sell';
      tokenAmount: bigint;
      quoteAmount: bigint;
      price: string;
    },
  ): Promise<void> {
    const t = ctx.t;
    const burned = await st.ws.balance(MODULE_ADDRESS.burn, tok.denom);
    const circulating = tok.totalSupply - burned;
    const tags = new Set<string>();
    if (tok.creator && tr.trader === tok.creator) tags.add('creator');
    if (tr.trader !== tok.creator && st.height <= tok.createdHeight + st.caches.sniperBlocks)
      tags.add('sniper');
    if (tok.creator && tr.trader !== tok.creator) {
      const meta = await st.ws.getMeta(tr.trader);
      if (meta?.firstFunder === tok.creator) tags.add('insider');
    }
    if (tok.bundlers.includes(tr.trader)) tags.add('bundler');
    const id = `${st.height}:${t.idx}:${ev.index}`;
    st.trades.push({
      id,
      height: st.height,
      txIndex: t.idx,
      eventIndex: ev.index,
      txHash: t.hash,
      ts: st.time,
      ta: tok.ta,
      venue: tr.venue,
      poolId: tr.poolId,
      side: tr.side,
      trader: tr.trader,
      tokenAmount: tr.tokenAmount,
      quoteAmount: tr.quoteAmount,
      price: tr.price,
      mcap: valueOf(tr.price, circulating > 0n ? circulating : 0n, tok.decimals),
      app: ctx.app,
      tags,
    });
    st.dirtyTokens.add(tok.ta);
    st.touch(tr.trader, t);
    const k = `${tr.trader}|${tok.ta}`;
    const ops = ctx.tradeOps.get(k) ?? [];
    ops.push({ side: tr.side, tokens: tr.tokenAmount, quote: tr.quoteAmount });
    ctx.tradeOps.set(k, ops);
  }

  private async position(st: BlockState, address: string, ta: string) {
    const k = `${address}|${ta}`;
    const cur = st.positions.get(k);
    if (cur) return cur;
    const [row] = await st.tx<
      Array<{
        balance: string;
        cost_basis_quote: string;
        realized_pnl_quote: string;
        bought_quote: string;
        sold_quote: string;
        buys: number;
        sells: number;
        transfer_in: boolean;
        first_at: Date | null;
        last_at: Date | null;
      }>
    >`select balance, cost_basis_quote, realized_pnl_quote, bought_quote, sold_quote, buys, sells, transfer_in, first_at, last_at
      from positions where address = ${address} and ta = ${ta}`;
    const p: PositionState = row
      ? {
          balance: BigInt(row.balance),
          cost: BigInt(row.cost_basis_quote),
          realized: BigInt(row.realized_pnl_quote),
          bought: BigInt(row.bought_quote),
          sold: BigInt(row.sold_quote),
          buys: row.buys,
          sells: row.sells,
          transferIn: row.transfer_in,
        }
      : emptyPosition();
    const rec = {
      address,
      ta,
      p,
      firstAt: row?.first_at ?? null,
      lastAt: row?.last_at ?? st.time,
      isNew: !row,
    };
    st.positions.set(k, rec);
    return rec;
  }

  /**
   * Positions of one tx: trades in event order (buy adds cost, sell realizes PnL), then whatever the
   * bank moved beyond the trades counts as a transfer (P06 §3: zero cost, `transfer_in`).
   */
  private async applyPositions(st: BlockState, ctx: TxCtx): Promise<void> {
    const keys = new Set<string>(ctx.tradeOps.keys());
    for (const [addr, m] of ctx.msgDeltas)
      for (const denom of m.keys()) {
        const tok = st.token(denom);
        if (tok) keys.add(`${addr}|${tok.ta}`);
      }
    for (const k of keys) {
      const [address, ta] = k.split('|') as [string, string];
      if (isModuleAddress(address) || addressKind(address) !== 'account') continue;
      const rec = await this.position(st, address, ta);
      let tradeDelta = 0n;
      for (const op of ctx.tradeOps.get(k) ?? []) {
        if (op.side === 'buy') {
          rec.p = applyBuy(rec.p, op.tokens, op.quote);
          tradeDelta += op.tokens;
        } else {
          rec.p = applySell(rec.p, op.tokens, op.quote);
          tradeDelta -= op.tokens;
        }
      }
      const bank = ctx.msgDeltas.get(address)?.get(`t/${ta}`) ?? 0n;
      rec.p = applyTransfer(rec.p, bank - tradeDelta);
      rec.firstAt ??= st.time;
      rec.lastAt = st.time;
    }
  }

  /** Bundlers: non-creator buyers in the creation block that share a first funder (P06 §3). */
  private tagBundlers(st: BlockState): void {
    for (const ta of st.newTokens) {
      const tok = st.tokenByTa(ta);
      if (!tok) continue;
      const buyers = new Set(
        st.trades
          .filter((t) => t.ta === ta && t.side === 'buy' && t.trader !== tok.creator)
          .map((t) => t.trader),
      );
      const byFunder = new Map<string, string[]>();
      for (const b of buyers) {
        const f = st.ws.meta.get(b)?.firstFunder;
        if (!f) continue;
        byFunder.set(f, [...(byFunder.get(f) ?? []), b]);
      }
      const bundlers = [...byFunder.values()].filter((g) => g.length >= 2).flat();
      if (bundlers.length === 0) continue;
      st.tokenUpdates.set(tok.denom, { ...tok, bundlers });
      st.bundlerUpdates.set(ta, bundlers);
      for (const t of st.trades)
        if (t.ta === ta && bundlers.includes(t.trader)) t.tags.add('bundler');
    }
  }

  private detectBoost(st: BlockState, ctx: TxCtx): void {
    const ta = ctx.extras.boost;
    if (ctx.app !== 'screener' || !ta || addressKind(ta) !== 'ta' || !st.tokenByTa(ta)) return;
    ctx.t.msgs.forEach((m, i) => {
      if (m.typeUrl !== '/cosmos.distribution.v1beta1.MsgFundCommunityPool') return;
      const decoded = decodeMsg({ typeUrl: m.typeUrl, value: m.value });
      const depositor = decoded.fields.find((x) => x.kind === 'address')?.value ?? ctx.t.signer;
      const funded = ctx.msgDeltas.get(depositor)?.get(QUOTE) ?? 0n;
      if (funded >= 0n) return;
      st.boostRows.push({
        id: `${st.height}:${ctx.t.idx}:${i}`,
        ta,
        payer: depositor,
        amount: -funded,
        hash: ctx.t.hash,
      });
    });
  }

  // ------------------------------------------------------------------ activity

  private buildActivity(st: BlockState, ctx: TxCtx, summaries: string[]): void {
    const t = ctx.t;
    let n = 0;
    const nextId = () => `${st.height}:${t.idx}:${n++}`;
    const fmt = (denom: string, amount: bigint) => {
      const d = st.caches.decimalsOf(denom);
      const label = denom === QUOTE ? DENOM.display : (st.token(denom)?.symbol ?? denom);
      return `${formatAmount(amount < 0n ? -amount : amount, d ?? 0)} ${label}`;
    };
    const amountsOf = (addr: string) =>
      [...(ctx.msgDeltas.get(addr) ?? new Map<string, bigint>())]
        .filter(([, v]) => v !== 0n)
        .map(([denom, v]) => ({
          denom,
          amount: (v < 0n ? -v : v).toString(),
          dir: v < 0n ? ('out' as const) : ('in' as const),
        }));
    const firstMsg = t.msgs[0]?.typeUrl ?? '';
    const success = t.code === 0;
    if (t.signer) {
      let kind = KIND_BY_MSG[firstMsg] ?? 'other';
      const role = ctx.roles.get(t.signer);
      if (role && kind === 'other') kind = role.kind;
      let counterparty: string | null = null;
      if (kind === 'send') {
        const others = [...ctx.msgDeltas.keys()].filter(
          (a) => a !== t.signer && !isModuleAddress(a),
        );
        counterparty = others[0] ?? null;
      } else if (role) counterparty = role.counterparty;
      const base = summaries[0] ?? 'Transaction';
      const more = summaries.length > 1 ? ` (+${summaries.length - 1} more)` : '';
      st.activity.push({
        address: t.signer,
        id: nextId(),
        txIndex: t.idx,
        hash: t.hash,
        kind,
        summary: `${success ? '' : 'Failed: '}${base}${more}`,
        amounts: success ? amountsOf(t.signer) : [],
        counterparty,
        app: ctx.app,
        success,
      });
    }
    if (!success) return;
    const seen = new Set<string>([t.signer]);
    for (const [addr, role] of ctx.roles) {
      if (seen.has(addr) || isModuleAddress(addr)) continue;
      seen.add(addr);
      st.activity.push({
        address: addr,
        id: nextId(),
        txIndex: t.idx,
        hash: t.hash,
        kind: role.kind,
        summary: role.summary ?? summaryForRole(role.kind, role.counterparty),
        amounts: role.amounts ?? amountsOf(addr),
        counterparty: role.counterparty,
        app: ctx.app,
        success,
      });
    }
    for (const [addr, deltas] of ctx.msgDeltas) {
      if (seen.has(addr) || isModuleAddress(addr) || addressKind(addr) !== 'account') continue;
      const moved = [...deltas].filter(([, v]) => v !== 0n);
      if (moved.length === 0) continue;
      seen.add(addr);
      const incoming = moved.filter(([, v]) => v > 0n);
      const from = ctx.senders.get(addr) ?? t.signer;
      const kind = incoming.length === moved.length ? 'receive' : 'other';
      st.activity.push({
        address: addr,
        id: nextId(),
        txIndex: t.idx,
        hash: t.hash,
        kind,
        summary:
          kind === 'receive'
            ? `Received ${incoming.map(([d, v]) => fmt(d, v)).join(' + ')} from ${shorten(from)}`
            : `Balance changed by ${shorten(t.signer)}`,
        amounts: amountsOf(addr),
        counterparty: kind === 'receive' ? from : t.signer,
        app: ctx.app,
        success,
      });
    }
    for (const g of ctx.graduations) {
      st.activity.push({
        address: g.creator,
        id: nextId(),
        txIndex: t.idx,
        hash: t.hash,
        kind: 'graduated',
        summary: g.summary,
        amounts: [],
        counterparty: null,
        app: ctx.app,
        success,
      });
    }
  }

  // ------------------------------------------------------------------ bulk writes

  private async flush(st: BlockState): Promise<BlockOutput> {
    const tx = st.tx;
    const b = st.block;
    const h = b.height;
    await tx`insert into blocks (height, hash, time, proposer, tx_count, gas_used, gas_wanted)
      values (${h}, ${b.hash}, ${b.time}, ${b.proposer}, ${b.txs.length}, ${b.gasUsed}, ${b.gasWanted})
      on conflict (height) do nothing`;

    if (st.txRows.length) {
      const r = st.txRows;
      await tx`insert into txs (hash, height, idx, time, code, codespace, signer, fee, gas_used, gas_wanted, memo, app, memo_extras, raw_log)
        select x.hash, ${h}, x.idx, ${b.time}, x.code, x.codespace, x.signer, x.fee, x.gas_used, x.gas_wanted, x.memo, x.app, x.extras::jsonb, x.log
        from unnest(${r.map((x) => x.hash)}::text[], ${r.map((x) => x.idx)}::int[], ${r.map((x) => x.code)}::int[],
          ${r.map((x) => x.codespace)}::text[], ${r.map((x) => x.signer)}::text[], ${r.map((x) => x.fee)}::numeric[],
          ${r.map((x) => x.gasUsed)}::bigint[], ${r.map((x) => x.gasWanted)}::bigint[], ${r.map((x) => x.memo)}::text[],
          ${r.map((x) => x.app)}::text[], ${r.map((x) => x.extras)}::text[], ${r.map((x) => x.log)}::text[])
          as x(hash, idx, code, codespace, signer, fee, gas_used, gas_wanted, memo, app, extras, log)
        on conflict (hash) do nothing`;
    }
    if (st.msgRows.length) {
      const r = st.msgRows;
      await tx`insert into tx_msgs (tx_hash, idx, type_url, summary)
        select * from unnest(${r.map((x) => x.hash)}::text[], ${r.map((x) => x.idx)}::int[], ${r.map((x) => x.typeUrl)}::text[],
          ${r.map((x) => x.summary)}::text[]) on conflict do nothing`;
    }
    if (st.eventRows.length) {
      const r = st.eventRows;
      await tx`insert into events_raw (height, tx_index, event_index, type, attrs)
        select ${h}, x.ti, x.ei, x.ty, x.a::jsonb from unnest(${r.map((x) => x.txIndex)}::int[], ${r.map((x) => x.index)}::int[],
          ${r.map((x) => x.type)}::text[], ${r.map((x) => x.attrs)}::text[]) as x(ti, ei, ty, a)
        on conflict do nothing`;
    }
    if (st.txAddresses.size) {
      const r = [...st.txAddresses.values()];
      await tx`insert into tx_addresses (address, height, idx, hash)
        select x.a, ${h}, x.i, x.hs from unnest(${r.map((x) => x.address)}::text[], ${r.map((x) => x.idx)}::int[], ${r.map((x) => x.hash)}::text[]) as x(a, i, hs)
        on conflict do nothing`;
    }

    // balances
    if (st.ws.changedBalances.size) {
      const keys = [...st.ws.changedBalances];
      const addrs: string[] = [];
      const denoms: string[] = [];
      const amounts: string[] = [];
      for (const k of keys) {
        const i = k.indexOf('|');
        addrs.push(k.slice(0, i));
        denoms.push(k.slice(i + 1));
        amounts.push((st.ws.balances.get(k) ?? 0n).toString());
      }
      await tx`insert into balances (address, denom, amount, updated_height)
        select x.a, x.d, x.m, ${h} from unnest(${addrs}::text[], ${denoms}::text[], ${amounts}::numeric[]) as x(a, d, m)
        on conflict (address, denom) do update set amount = excluded.amount, updated_height = excluded.updated_height`;
    }
    // address meta (new addresses) and signer tx counts
    if (st.ws.newMeta.size) {
      const r = [...st.ws.newMeta];
      await tx`insert into address_meta (address, first_seen_height, first_seen_at, first_funder, is_module)
        select x.a, ${h}, ${b.time}, x.f, x.m from unnest(${r.map(([a]) => a)}::text[], ${r.map(([, m]) => m.firstFunder)}::text[],
          ${r.map(([a]) => isModuleAddress(a))}::bool[]) as x(a, f, m)
        on conflict (address) do nothing`;
    }
    if (st.signerCounts.size) {
      const r = [...st.signerCounts];
      await tx`update address_meta m set tx_count = m.tx_count + x.n
        from unnest(${r.map(([a]) => a)}::text[], ${r.map(([, n]) => n)}::int[]) as x(a, n) where m.address = x.a`;
    }

    // curves, pools
    const curves = [...st.curves.values()].filter((c) => c.dirty);
    if (curves.length) {
      await tx`update curves c set v_quote = x.vq, v_token = x.vt, r_quote = x.rq, r_token = x.rt, reserved_token = x.rs,
          progress_bps = x.p, creator_fees_accrued = x.cf
        from unnest(${curves.map((c) => c.ta)}::text[], ${curves.map((c) => c.vQuote.toString())}::numeric[],
          ${curves.map((c) => c.vToken.toString())}::numeric[], ${curves.map((c) => c.rQuote.toString())}::numeric[],
          ${curves.map((c) => c.rToken.toString())}::numeric[], ${curves.map((c) => c.reservedToken.toString())}::numeric[],
          ${curves.map((c) => c.progressBps)}::int[], ${curves.map((c) => c.creatorFees.toString())}::numeric[])
          as x(ta, vq, vt, rq, rt, rs, p, cf)
        where c.ta = x.ta`;
    }
    const pools = [...st.changedPools]
      .map((id) => this.caches.pools.get(id))
      .filter((p): p is PoolInfo => !!p);
    if (pools.length) {
      await tx`update pools p set reserve0 = x.r0, reserve1 = x.r1, total_shares = x.ts
        from unnest(${pools.map((p) => p.id)}::bigint[], ${pools.map((p) => p.reserve0.toString())}::numeric[],
          ${pools.map((p) => p.reserve1.toString())}::numeric[], ${pools.map((p) => p.totalShares.toString())}::numeric[]) as x(id, r0, r1, ts)
        where p.id = x.id`;
      await tx`insert into pool_snapshots (pool_id, height, time, reserve0, reserve1, total_shares)
        select x.id, ${h}, ${b.time}, x.r0, x.r1, x.ts from unnest(${pools.map((p) => p.id)}::bigint[], ${pools.map((p) => p.reserve0.toString())}::numeric[],
          ${pools.map((p) => p.reserve1.toString())}::numeric[], ${pools.map((p) => p.totalShares.toString())}::numeric[]) as x(id, r0, r1, ts)
        on conflict (pool_id, height) do update set reserve0 = excluded.reserve0, reserve1 = excluded.reserve1, total_shares = excluded.total_shares`;
    }
    if (st.swapRows.length) {
      const r = st.swapRows;
      await tx`insert into pool_swaps (id, pool_id, height, ts, tx_hash, sender, denom_in, amount_in, denom_out, amount_out, fee_amount, protocol_fee)
        select x.id, x.p, ${h}, ${b.time}, x.hs, x.s, x.di, x.ai, x.dout, x.ao, x.f, x.pf
        from unnest(${r.map((x) => x.id)}::text[], ${r.map((x) => x.poolId)}::bigint[], ${r.map((x) => x.hash)}::text[], ${r.map((x) => x.sender)}::text[],
          ${r.map((x) => x.denomIn)}::text[], ${r.map((x) => x.amountIn.toString())}::numeric[], ${r.map((x) => x.denomOut)}::text[],
          ${r.map((x) => x.amountOut.toString())}::numeric[], ${r.map((x) => x.feeAmount.toString())}::numeric[], ${r.map((x) => x.protocolFee.toString())}::numeric[])
          as x(id, p, hs, s, di, ai, dout, ao, f, pf)
        on conflict (id) do nothing`;
    }
    if (st.liquidityRows.length) {
      const r = st.liquidityRows;
      await tx`insert into liquidity_events (id, pool_id, height, ts, tx_hash, sender, kind, amount0, amount1, shares)
        select x.id, x.p, ${h}, ${b.time}, x.hs, x.s, x.k, x.a0, x.a1, x.sh
        from unnest(${r.map((x) => x.id)}::text[], ${r.map((x) => x.poolId)}::bigint[], ${r.map((x) => x.hash)}::text[], ${r.map((x) => x.sender)}::text[],
          ${r.map((x) => x.kind)}::text[], ${r.map((x) => x.amount0.toString())}::numeric[], ${r.map((x) => x.amount1.toString())}::numeric[],
          ${r.map((x) => x.shares.toString())}::numeric[]) as x(id, p, hs, s, k, a0, a1, sh)
        on conflict (id) do nothing`;
    }
    for (const [ta, bundlers] of st.bundlerUpdates)
      await tx`update tokens set bundlers = ${bundlers}::text[] where ta = ${ta}`;

    // trades, token prices, candles
    const candles: BlockOutput['candles'] = [];
    const shortCandles: BlockOutput['shortCandles'] = [];
    if (st.trades.length) {
      const r = st.trades;
      await tx`insert into trades (id, height, tx_index, event_index, tx_hash, ts, ta, venue, pool_id, side, trader, token_amount, quote_amount, price, mcap, app, tags)
        select x.id, ${h}, x.ti, x.ei, x.hs, ${b.time}, x.ta, x.v, x.p, x.sd, x.tr, x.tk, x.q, x.pr, x.mc, x.app,
          array(select jsonb_array_elements_text(x.tags::jsonb))
        from unnest(${r.map((x) => x.id)}::text[], ${r.map((x) => x.txIndex)}::int[], ${r.map((x) => x.eventIndex)}::int[], ${r.map((x) => x.txHash)}::text[],
          ${r.map((x) => x.ta)}::text[], ${r.map((x) => x.venue)}::text[], ${r.map((x) => x.poolId)}::bigint[], ${r.map((x) => x.side)}::text[],
          ${r.map((x) => x.trader)}::text[], ${r.map((x) => x.tokenAmount.toString())}::numeric[], ${r.map((x) => x.quoteAmount.toString())}::numeric[],
          ${r.map((x) => x.price)}::numeric[], ${r.map((x) => x.mcap)}::numeric[], ${r.map((x) => x.app)}::text[],
          ${r.map((x) => JSON.stringify([...x.tags]))}::text[])
          as x(id, ti, ei, hs, ta, v, p, sd, tr, tk, q, pr, mc, app, tags)
        on conflict do nothing`;
      // last price, ATH, last trade time per token
      const last = new Map<string, { price: string; max: string }>();
      for (const t of r) {
        const cur = last.get(t.ta);
        const max = cur ? maxDec(cur.max, t.price) : t.price;
        last.set(t.ta, { price: t.price, max });
      }
      const lt = [...last];
      await tx`update tokens t set last_price = x.p, ath_price = greatest(t.ath_price, x.m), last_trade_at = ${b.time}
        from unnest(${lt.map(([ta]) => ta)}::text[], ${lt.map(([, v]) => v.price)}::numeric[], ${lt.map(([, v]) => v.max)}::numeric[]) as x(ta, p, m)
        where t.ta = x.ta`;
      // candles: fold the block's trades per (subject, tf, bucket), then merge with stored rows
      const acc = new Map<string, { subject: string; tf: Tf; c: CandleAcc }>();
      const tsMs = b.time.getTime();
      for (const t of r) {
        const vol = quoteDec(t.quoteAmount);
        const subjects = t.poolId !== null ? [t.ta, `pool:${t.poolId}`] : [t.ta];
        for (const subject of subjects)
          for (const tf of [...DB_TIMEFRAMES, ...SHORT_TIMEFRAMES] as Tf[]) {
            const bt = bucketStart(tsMs, tf);
            const k = `${subject}|${tf}|${bt}`;
            const cur = acc.get(k);
            acc.set(k, { subject, tf, c: foldCandle(cur?.c, bt, t.price, vol) });
          }
      }
      const dbRows = [...acc.values()].filter((x) =>
        (DB_TIMEFRAMES as readonly string[]).includes(x.tf),
      );
      for (const x of acc.values())
        if (!(DB_TIMEFRAMES as readonly string[]).includes(x.tf))
          shortCandles.push({ subject: x.subject, tf: x.tf, candle: x.c });
      if (dbRows.length) {
        const merged = await tx<
          Array<{
            subject: string;
            tf: Tf;
            t: Date;
            o: string;
            h: string;
            l: string;
            c: string;
            v: string;
            n: number;
          }>
        >`
          insert into candles (subject, tf, t, o, h, l, c, v, n)
          select x.s, x.tf, to_timestamp(x.t / 1000.0), x.o, x.h, x.l, x.c, x.v, x.n
          from unnest(${dbRows.map((x) => x.subject)}::text[], ${dbRows.map((x) => x.tf)}::text[], ${dbRows.map((x) => x.c.t)}::bigint[],
            ${dbRows.map((x) => x.c.o)}::numeric[], ${dbRows.map((x) => x.c.h)}::numeric[], ${dbRows.map((x) => x.c.l)}::numeric[],
            ${dbRows.map((x) => x.c.c)}::numeric[], ${dbRows.map((x) => x.c.v)}::numeric[], ${dbRows.map((x) => x.c.n)}::int[])
            as x(s, tf, t, o, h, l, c, v, n)
          on conflict (subject, tf, t) do update set h = greatest(candles.h, excluded.h), l = least(candles.l, excluded.l),
            c = excluded.c, v = candles.v + excluded.v, n = candles.n + excluded.n
          returning subject, tf, t, o, h, l, c, v, n`;
        for (const m of merged)
          candles.push({
            subject: m.subject,
            tf: m.tf,
            candle: { t: m.t.getTime(), o: m.o, h: m.h, l: m.l, c: m.c, v: m.v, n: m.n },
          });
      }
    }

    // positions
    const pos = [...st.positions.values()];
    if (pos.length) {
      await tx`insert into positions (address, ta, balance, cost_basis_quote, realized_pnl_quote, bought_quote, sold_quote, buys, sells, transfer_in, first_at, last_at)
        select * from unnest(${pos.map((x) => x.address)}::text[], ${pos.map((x) => x.ta)}::text[], ${pos.map((x) => x.p.balance.toString())}::numeric[],
          ${pos.map((x) => x.p.cost.toString())}::numeric[], ${pos.map((x) => x.p.realized.toString())}::numeric[], ${pos.map((x) => x.p.bought.toString())}::numeric[],
          ${pos.map((x) => x.p.sold.toString())}::numeric[], ${pos.map((x) => x.p.buys)}::int[], ${pos.map((x) => x.p.sells)}::int[],
          ${pos.map((x) => x.p.transferIn)}::bool[], ${pos.map((x) => x.firstAt)}::timestamptz[], ${pos.map((x) => x.lastAt)}::timestamptz[])
        on conflict (address, ta) do update set balance = excluded.balance, cost_basis_quote = excluded.cost_basis_quote,
          realized_pnl_quote = excluded.realized_pnl_quote, bought_quote = excluded.bought_quote, sold_quote = excluded.sold_quote,
          buys = excluded.buys, sells = excluded.sells, transfer_in = excluded.transfer_in, first_at = excluded.first_at, last_at = excluded.last_at`;
    }

    // activity
    if (st.activity.length) {
      const r = st.activity;
      await tx`insert into activity (address, id, height, tx_index, ts, tx_hash, kind, summary, amounts, counterparty, app, success)
        select x.a, x.id, ${h}, x.ti, ${b.time}, x.hs, x.k, x.s, x.am::jsonb, x.cp, x.app, x.ok
        from unnest(${r.map((x) => x.address)}::text[], ${r.map((x) => x.id)}::text[], ${r.map((x) => x.txIndex)}::int[], ${r.map((x) => x.hash)}::text[],
          ${r.map((x) => x.kind)}::text[], ${r.map((x) => x.summary)}::text[], ${r.map((x) => JSON.stringify(x.amounts))}::text[],
          ${r.map((x) => x.counterparty)}::text[], ${r.map((x) => x.app)}::text[], ${r.map((x) => x.success)}::bool[])
          as x(a, id, ti, hs, k, s, am, cp, app, ok)
        on conflict do nothing`;
    }
    if (st.boostRows.length) {
      const r = st.boostRows;
      await tx`insert into token_boosts (id, ta, payer, amount, height, ts, tx_hash)
        select x.id, x.ta, x.p, x.a, ${h}, ${b.time}, x.hs from unnest(${r.map((x) => x.id)}::text[], ${r.map((x) => x.ta)}::text[],
          ${r.map((x) => x.payer)}::text[], ${r.map((x) => x.amount.toString())}::numeric[], ${r.map((x) => x.hash)}::text[]) as x(id, ta, p, a, hs)
        on conflict do nothing`;
      for (const x of r) st.dirtyTokens.add(x.ta);
    }

    // validator uptime: signatures of block h-1, in 100-block buckets; '*' counts the blocks
    if (b.signers.length && h > 1) {
      const bucket = Math.floor((h - 1) / 100);
      const cons = ['*', ...new Set(b.signers)];
      await tx`insert into validator_signing (cons_address, bucket, signed, total)
        select x.c, ${bucket}, 1, 1 from unnest(${cons}::text[]) as x(c)
        on conflict (cons_address, bucket) do update set signed = validator_signing.signed + 1, total = validator_signing.total + 1`;
    }

    return {
      height: h,
      txs: b.txs.map((t) => ({ hash: t.hash, height: h, code: t.code })),
      tradeIds: st.trades.map((t) => t.id),
      activity: st.activity.map((a) => ({ address: a.address, id: a.id })),
      pools: [...st.changedPools],
      nftActivity: st.nftActivity,
      candles,
      shortCandles,
      dirtyTokens: [...st.dirtyTokens],
      newTokens: [...st.newTokens],
      dirtyCollections: [...st.dirtyCollections],
      metadataQueued: st.metadataQueued,
      tradeCount: st.trades.length,
    };
  }
}

// ------------------------------------------------------------------ helpers

function evId(st: BlockState, t: ParsedTx, ev: Ev): string {
  return `${st.height}:${t.idx}:${ev.index}`;
}

function socials(md: F): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['x', 'telegram', 'website']) if (S(md[k])) out[k] = S(md[k]);
  return out;
}

function rawAttrs(ev: Ev): string {
  return JSON.stringify(
    ev.type.startsWith('degen.') || ev.type.startsWith('cosmos.nft.')
      ? typedAttrs(ev.attrs)
      : ev.attrs,
  );
}

function summaryForRole(kind: string, counterparty: string | null): string {
  const who = counterparty ? ` with ${shorten(counterparty)}` : '';
  switch (kind) {
    case 'nft_sell':
      return `Sold an NFT${who}`;
    case 'nft_buy':
      return `Bought an NFT${who}`;
    case 'bridge_in':
      return 'Bridged tokens in';
    default:
      return `Activity${who}`;
  }
}
