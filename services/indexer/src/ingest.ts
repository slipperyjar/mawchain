/**
 * Ingester (P06 §1): height cursor in the DB, backfill from genesis with a concurrent prefetch
 * window, live mode woken by the NewBlock WebSocket, one DB transaction per block, then the WS
 * fan-out through Redis and the dirty sets for the stats worker.
 *
 * Blocks are always read over HTTP (`block` + `block_results`); the WebSocket only says "there is a
 * new height", so a dropped WS costs latency, never data.
 */
import { performance } from 'node:perf_hooks';
import { fromBech32, toBech32 } from '@degen/sdk/address';
import type { Timeframe } from '@degen/types';
import {
  KEYS,
  MODULE_ACCOUNTS,
  MODULE_ADDRESS,
  SHORT_CANDLES_TTL_MS,
  candleAccDto,
  ch,
  fetchActivity,
  fetchBlock,
  fetchNftActivity,
  fetchPools,
  fetchTradesByIds,
  isModuleAddress,
  mergeCandle,
  publishWs,
  type CandleAcc,
  type IndexerEnv,
  type Logger,
  type Redis,
  type Sql,
  type WsPublish,
} from '@degen/service-shared';
import { parseBlock, type ParsedBlock } from './block.ts';
import type { IndexerMetrics } from './metrics.ts';
import { BlockProcessor, type BlockOutput } from './processor.ts';
import { type CometRpc, NewBlockSubscription, RpcError } from './rpc.ts';
import { Caches } from './state.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The parts of genesis app_state the indexer reads (balances and gentx self-delegations). */
interface GenesisAppState {
  bank?: { balances?: Array<{ address: string; coins: Array<{ denom: string; amount: string }> }> };
  genutil?: {
    gen_txs?: Array<{
      body?: {
        messages?: Array<{
          '@type'?: string;
          delegator_address?: string;
          validator_address?: string;
          value?: { denom?: string; amount?: string };
        }>;
      };
    }>;
  };
  [module: string]: unknown;
}

export interface IngesterDeps {
  sql: Sql;
  redis: Redis;
  rpc: CometRpc;
  env: IndexerEnv;
  log: Logger;
  metrics: IndexerMetrics;
  /** Called when a block queued NFT metadata (wakes the metadata worker). */
  onMetadataQueued?: () => void;
}

/** Thrown for states the ingester cannot leave by retrying (wrong chain, pruned node). */
export class FatalIngestError extends Error {}

export class Ingester {
  readonly caches = new Caches();
  /** Public for the fixture loader (tests and `fixtures:replay`). */
  readonly processor: BlockProcessor;
  private chainHeight = 0;
  private wake: (() => void) | null = null;
  private stopped = false;
  private sub: NewBlockSubscription | null = null;

  constructor(private readonly d: IngesterDeps) {
    this.processor = new BlockProcessor(d.sql, this.caches);
  }

  /** Creates the cursor row, checks the chain id and loads genesis balances once. */
  async init(): Promise<number> {
    const { sql, env, log } = this.d;
    await sql`insert into indexer_state (id, chain_id) values (1, ${env.chainId}) on conflict (id) do nothing`;
    const [state] = await sql<Array<{ chain_id: string; height: number; genesis_loaded: boolean }>>`
      select chain_id, height, genesis_loaded from indexer_state where id = 1`;
    if (!state) throw new FatalIngestError('indexer_state row is missing');
    if (state.chain_id !== env.chainId)
      throw new FatalIngestError(
        `database belongs to chain ${state.chain_id}, config says ${env.chainId}: use a fresh database`,
      );
    const status = await this.d.rpc.status();
    if (status.node_info.network !== env.chainId)
      throw new FatalIngestError(
        `RPC serves chain ${status.node_info.network}, config says ${env.chainId}`,
      );
    this.chainHeight = Number(status.sync_info.latest_block_height);
    if (!state.genesis_loaded) {
      const earliest = Number(status.sync_info.earliest_block_height);
      const start = await this.loadGenesis();
      if (earliest > start + 1)
        throw new FatalIngestError(
          `RPC node is pruned (earliest block ${earliest}); the indexer needs an archive node from height ${start + 1}`,
        );
      log.info({ height: start }, 'genesis loaded');
      return start;
    }
    return state.height;
  }

  /**
   * Genesis state that no block event carries: bank balances and the gentx self-delegations
   * (delegator − value, bonded pool + value). Module states other than bank must be empty at
   * genesis (01 §4); anything else is reported so `reconcile` can be run.
   */
  async loadGenesis(): Promise<number> {
    const { sql, rpc, log } = this.d;
    const g = (await rpc.genesis()) as {
      initial_height?: string | number;
      app_state?: Record<string, unknown>;
    };
    const initial = Number(g.initial_height ?? 1) || 1;
    const app = (g.app_state ?? {}) as GenesisAppState;
    const bal = new Map<string, bigint>();
    const add = (addr: string, denom: string, v: bigint) => {
      const k = `${addr}|${denom}`;
      bal.set(k, (bal.get(k) ?? 0n) + v);
    };
    for (const b of app.bank?.balances ?? [])
      for (const c of b.coins) add(b.address, c.denom, BigInt(c.amount));
    for (const tx of app.genutil?.gen_txs ?? [])
      for (const m of tx.body?.messages ?? []) {
        if (m['@type'] !== '/cosmos.staking.v1beta1.MsgCreateValidator') continue;
        const delegator: string =
          m.delegator_address || toBech32(fromBech32(String(m.validator_address)).data);
        const v = BigInt(String(m.value?.amount ?? '0'));
        add(delegator, String(m.value?.denom), -v);
        add(MODULE_ADDRESS.bonded_tokens_pool, String(m.value?.denom), v);
      }
    for (const [mod, path] of [
      ['token', 'tokens'],
      ['amm', 'pools'],
      ['names', 'names'],
      ['nftlaunch', 'collections'],
      ['nftmarket', 'listings'],
    ] as const) {
      const list = (app[mod] as Record<string, unknown> | undefined)?.[path];
      if (Array.isArray(list) && list.length > 0)
        log.warn(
          { module: mod, count: list.length },
          'genesis module state is not imported; run `pnpm indexer:reconcile`',
        );
    }
    const rows = [...bal].filter(([, v]) => v !== 0n);
    const addrs = rows.map(([k]) => k.slice(0, k.indexOf('|')));
    const denoms = rows.map(([k]) => k.slice(k.indexOf('|') + 1));
    const amounts = rows.map(([, v]) => v.toString());
    const unique = [...new Set([...addrs, ...Object.values(MODULE_ADDRESS)])];
    await sql.begin(async (tx) => {
      if (rows.length)
        await tx`insert into balances (address, denom, amount, updated_height)
          select x.a, x.d, x.m, ${initial - 1} from unnest(${addrs}::text[], ${denoms}::text[], ${amounts}::numeric[]) as x(a, d, m)
          on conflict (address, denom) do update set amount = excluded.amount`;
      await tx`insert into address_meta (address, first_seen_height, first_seen_at, is_module, label)
        select x.a, ${initial - 1}, null, x.m, x.l from unnest(${unique}::text[], ${unique.map(isModuleAddress)}::bool[],
          ${unique.map((a) => moduleLabel(a))}::text[]) as x(a, m, l)
        on conflict (address) do update set is_module = excluded.is_module, label = coalesce(address_meta.label, excluded.label)`;
      await tx`update indexer_state set genesis_loaded = true, height = ${initial - 1}, updated_at = now()`;
    });
    this.caches.invalidate();
    return initial - 1;
  }

  /** Main loop; resolves when `stop()` is called, rejects on a fatal error. */
  async run(startHeight: number): Promise<void> {
    const { env, log, rpc, metrics, redis } = this.d;
    this.sub = new NewBlockSubscription(env.rpcWsUrl, (h) => this.onHeight(h), log);
    this.sub.start();
    let height = startHeight;
    const inflight = new Map<number, Promise<ParsedBlock>>();
    let lastStatus = 0;
    while (!this.stopped) {
      const next = height + 1;
      if (next > this.chainHeight || Date.now() - lastStatus > 10_000) {
        try {
          const s = await rpc.status();
          this.chainHeight = Math.max(this.chainHeight, Number(s.sync_info.latest_block_height));
          lastStatus = Date.now();
          await redis.set(KEYS.chainHeight, String(this.chainHeight));
        } catch (e) {
          log.warn({ err: (e as Error).message }, 'status failed');
        }
      }
      metrics.lag.set(Math.max(0, this.chainHeight - height));
      if (next > this.chainHeight) {
        await this.waitForBlock(2_000);
        continue;
      }
      const backfill = this.chainHeight - next > env.backfillLag;
      const windowEnd = Math.min(
        this.chainHeight,
        next + (backfill ? env.fetchConcurrency : 2) - 1,
      );
      for (let h = next; h <= windowEnd; h++) {
        if (inflight.has(h)) continue;
        const p = this.fetchBlock(h);
        p.catch(() => undefined); // awaited below; avoid unhandled rejections for prefetched blocks
        inflight.set(h, p);
      }
      const pending = inflight.get(next) as Promise<ParsedBlock>;
      inflight.delete(next);
      let block: ParsedBlock;
      try {
        block = await pending;
      } catch (e) {
        inflight.clear();
        if (e instanceof FatalIngestError) throw e;
        log.warn({ height: next, err: (e as Error).message }, 'block fetch failed, retrying');
        await sleep(1_000);
        continue;
      }
      if (block.chainId !== env.chainId)
        throw new FatalIngestError(
          `block ${next} is from chain ${block.chainId}, expected ${env.chainId}`,
        );
      const t0 = performance.now();
      let out: BlockOutput;
      try {
        out = await this.processor.process(block, { backfill });
      } catch (e) {
        inflight.clear();
        log.error({ height: next, err: (e as Error).stack }, 'block processing failed, retrying');
        metrics.errors.inc();
        await sleep(2_000);
        continue;
      }
      const ms = performance.now() - t0;
      height = next;
      metrics.height.set(height);
      metrics.blockMs.observe(ms);
      metrics.trades.inc(out.tradeCount);
      try {
        await this.afterCommit(block, out, backfill);
      } catch (e) {
        // The block is committed; a failed fan-out only delays live updates.
        log.warn({ height, err: (e as Error).message }, 'publish failed');
      }
      if (!backfill || height % 1000 === 0)
        log.debug(
          { height, txs: block.txs.length, trades: out.tradeCount, ms: Math.round(ms) },
          'block',
        );
    }
  }

  stop(): void {
    this.stopped = true;
    this.sub?.stop();
    this.wake?.();
  }

  private onHeight(h: number): void {
    if (h > this.chainHeight) this.chainHeight = h;
    this.wake?.();
  }

  private waitForBlock(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.wake = null;
        resolve();
      };
      const t = setTimeout(done, timeoutMs);
      this.wake = done;
    });
  }

  private async fetchBlock(h: number): Promise<ParsedBlock> {
    try {
      const [b, r] = await Promise.all([this.d.rpc.block(h), this.d.rpc.blockResults(h)]);
      return parseBlock(b, r);
    } catch (e) {
      if (e instanceof RpcError && /lowest height is|is not available/i.test(e.message))
        throw new FatalIngestError(
          `RPC node no longer has block ${h} (${e.message}); use an archive node`,
        );
      throw e;
    }
  }

  /** WS fan-out (live mode only), short candles in Redis and the dirty sets for the stats worker. */
  async afterCommit(block: ParsedBlock, out: BlockOutput, backfill: boolean): Promise<void> {
    const { sql, redis } = this.d;
    const p = redis.pipeline();
    p.set(KEYS.indexerHeight, String(out.height));
    if (out.dirtyTokens.length) p.sadd(KEYS.dirtyTokens, ...out.dirtyTokens);
    if (out.newTokens.length) p.sadd(KEYS.newTokens, ...out.newTokens);
    if (out.pools.length) p.sadd(KEYS.dirtyPools, ...out.pools.map(String));
    if (out.dirtyCollections.length) p.sadd(KEYS.dirtyCollections, ...out.dirtyCollections);
    await p.exec();
    if (out.metadataQueued) this.d.onMetadataQueued?.();

    const fresh = block.time.getTime() > Date.now() - SHORT_CANDLES_TTL_MS;
    const shortMerged = fresh ? await this.storeShortCandles(out.shortCandles) : [];
    if (backfill) return;

    const msgs: WsPublish[] = [];
    const summary = await fetchBlock(sql, out.height);
    if (summary) msgs.push({ ch: ch.blocks, data: summary });
    for (const t of out.txs)
      msgs.push({ ch: ch.tx(t.hash), data: { hash: t.hash, height: t.height, code: t.code } });
    for (const tr of await fetchTradesByIds(sql, out.tradeIds)) {
      msgs.push({ ch: ch.trades(tr.ta), data: tr });
      msgs.push({ ch: ch.walletTrades(tr.trader), data: tr });
    }
    for (const a of await fetchActivity(sql, out.activity))
      msgs.push({ ch: ch.wallet(a.address), data: a.activity });
    for (const pool of await fetchPools(sql, out.pools))
      msgs.push({ ch: ch.pool(pool.id), data: pool });
    for (const a of await fetchNftActivity(sql, out.nftActivity))
      msgs.push({ ch: ch.nft(a.collection), data: a });
    for (const c of [...out.candles, ...shortMerged]) {
      if (c.subject.startsWith('pool:')) continue;
      msgs.push({ ch: ch.candles(c.subject, c.tf as Timeframe), data: candleAccDto(c.candle) });
    }
    const sent = await publishWs(redis, msgs);
    this.d.metrics.wsPublished.inc(sent);
  }

  /** Merges the block's 1s/15s candles into the Redis sorted sets; returns the merged candles. */
  private async storeShortCandles(
    list: BlockOutput['shortCandles'],
  ): Promise<BlockOutput['shortCandles']> {
    if (list.length === 0) return [];
    const { redis } = this.d;
    const read = redis.pipeline();
    for (const c of list)
      read.zrangebyscore(KEYS.candles(c.subject, c.tf as '1s' | '15s'), c.candle.t, c.candle.t);
    const res = (await read.exec()) ?? [];
    const merged: BlockOutput['shortCandles'] = [];
    const write = redis.pipeline();
    const cutoff = Date.now() - SHORT_CANDLES_TTL_MS;
    list.forEach((c, i) => {
      const raw = (res[i]?.[1] as string[] | undefined)?.[0];
      const stored = raw ? (JSON.parse(raw) as CandleAcc) : undefined;
      const m = mergeCandle(stored, c.candle);
      const key = KEYS.candles(c.subject, c.tf as '1s' | '15s');
      write.zremrangebyscore(key, m.t, m.t);
      write.zadd(key, m.t, JSON.stringify(m));
      write.zremrangebyscore(key, '-inf', cutoff);
      write.pexpire(key, SHORT_CANDLES_TTL_MS);
      merged.push({ subject: c.subject, tf: c.tf, candle: m });
    });
    await write.exec();
    return merged;
  }
}

function moduleLabel(address: string): string | null {
  for (const name of MODULE_ACCOUNTS) if (MODULE_ADDRESS[name] === address) return `module:${name}`;
  return null;
}
