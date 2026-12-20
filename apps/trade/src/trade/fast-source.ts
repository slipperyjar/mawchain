/**
 * Warm router source (P13 §5 latency budget). The SDK router normally reads the curve and the pools
 * from chain REST on every quote; the terminal keeps that state in memory instead, fed by the live
 * indexer stream it already listens to (`pulse:*` upserts, `token:{ta}`, `pool:{id}`), so a click
 * quotes with pure math and no network round trip. Cold tokens (never seen live) are read from chain
 * REST once, then kept.
 *
 * Staleness is bounded: a snapshot is trusted while its token or pool is on a live channel, else for
 * `ttlMs`. A stale snapshot can only make the chain refuse the trade with "Price moved" (min out is
 * enforced on chain), never pay more than the slippage the trader set.
 */
import { DENOM } from '@degen/config';
import type {
  CurveSnapshot,
  DegenClient,
  PoolSnapshot,
  RouterParams,
  RouterSource,
} from '@degen/sdk';
import { taFromDenom } from '@degen/sdk/ta';
import type { Pool, TokenAddress, TokenStats } from '@degen/types';

/** Snapshots older than this are re-read from chain unless their channel is live. */
export const SNAPSHOT_TTL_MS = 5_000;
/** Router params are refreshed in the background after this; a click never waits for them. */
export const PARAMS_TTL_MS = 60_000;

interface Timed<T> {
  value: T;
  at: number;
}

export interface FastSourceOptions {
  ttlMs?: number;
  now?: () => number;
}

export class FastRouterSource implements RouterSource {
  private readonly curves = new Map<TokenAddress, Timed<CurveSnapshot>>();
  /** initial_real_token is fixed at curve creation (01 §8): read once per token, kept forever */
  private readonly initialReal = new Map<TokenAddress, string>();
  private readonly pools = new Map<number, Timed<PoolSnapshot>>();
  /** pools of a token denom were listed from chain at `at` */
  private readonly tokenPools = new Map<string, number>();
  private readonly liveTokens = new Map<TokenAddress, number>();
  private readonly livePools = new Map<number, number>();
  /**
   * Tokens whose memory is known to be behind the chain: one of our own trades just moved the
   * curve or pool, and the indexer stream that would update it lags a block or more. The next
   * quote reads chain REST once instead of trusting the live channel.
   */
  private readonly behind = new Set<TokenAddress>();
  private readonly inflight = new Map<string, Promise<void>>();
  private params: Timed<RouterParams> | null = null;
  private paramsLoad: Promise<RouterParams> | null = null;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(
    private readonly client: Pick<
      DegenClient,
      'getCurve' | 'getPoolsByDenom' | 'getPool' | 'routerParams'
    >,
    opts: FastSourceOptions = {},
  ) {
    this.ttlMs = opts.ttlMs ?? SNAPSHOT_TTL_MS;
    this.now = opts.now ?? Date.now;
  }

  // ---------------------------------------------------------------- live feed

  /** A live channel of this token is open (ref-counted); returns the release function. */
  holdToken(ta: TokenAddress): () => void {
    this.liveTokens.set(ta, (this.liveTokens.get(ta) ?? 0) + 1);
    return () => {
      const n = (this.liveTokens.get(ta) ?? 1) - 1;
      if (n <= 0) this.liveTokens.delete(ta);
      else this.liveTokens.set(ta, n);
    };
  }

  holdPool(id: number): () => void {
    this.livePools.set(id, (this.livePools.get(id) ?? 0) + 1);
    return () => {
      const n = (this.livePools.get(id) ?? 1) - 1;
      if (n <= 0) this.livePools.delete(id);
      else this.livePools.set(id, n);
    };
  }

  /** Indexer stats (WS `token:{ta}`, `pulse:*` items) → curve reserves. */
  ingestStats(ta: TokenAddress, stats: TokenStats): void {
    const c = stats.curve;
    if (!c) return;
    const prev = this.curves.get(ta)?.value;
    const initialRealToken =
      this.initialReal.get(ta) ?? prev?.initialRealToken ?? this.deriveInitialReal(c) ?? '';
    this.curves.set(ta, {
      value: {
        ta,
        vQuote: c.vQuote,
        vToken: c.vToken,
        rQuote: c.rQuote,
        rToken: c.rToken,
        initialRealToken,
        complete: c.complete,
      },
      at: this.now(),
    });
  }

  /** Indexer pool (WS `pool:{id}`, `GET /pools/:id`) → pool reserves. */
  ingestPool(p: Pool): void {
    this.pools.set(p.id, {
      value: {
        id: p.id,
        denom0: p.denom0,
        denom1: p.denom1,
        reserve0: p.reserve0,
        reserve1: p.reserve1,
        feeBps: p.feeBps,
      },
      at: this.now(),
    });
  }

  /**
   * `initial_real_token` of a curve from its reserves: buys and sells move `v_token` and `r_token` by
   * the same amount, so `v_token - r_token` stays `initial_virtual_token - initial_real_token` (01 §8).
   * Exact while governance has not changed `initial_virtual_token` since the curve was created; the
   * exact value is read from chain in the background and replaces it (a wrong guess can only make the
   * chain refuse the trade, never fill it worse than min out).
   */
  private deriveInitialReal(c: { vToken: string; rToken: string }): string | null {
    const p = this.params?.value;
    if (!p) return null;
    const v = BigInt(String(p.curve.initialVirtualToken)) - BigInt(c.vToken) + BigInt(c.rToken);
    return v > 0n ? v.toString() : null;
  }

  /**
   * One of our trades in this token landed or failed: its curve (or pools) moved under the live
   * feed. Without this a sell right after a few fast buys quotes on a curve that has not seen
   * them yet and is refused as "not enough liquidity".
   */
  markBehind(ta: TokenAddress): void {
    this.behind.add(ta);
  }

  // ---------------------------------------------------------------- params

  private loadParams(): Promise<RouterParams> {
    this.paramsLoad ??= this.client
      .routerParams()
      .then((value) => {
        this.params = { value, at: this.now() };
        return value;
      })
      .finally(() => {
        this.paramsLoad = null;
      });
    return this.paramsLoad;
  }

  /** Cached params right away (refreshed in the background when old); the first call loads them. */
  getParams(): Promise<RouterParams> {
    const p = this.params;
    if (!p) return this.loadParams();
    if (this.now() - p.at > PARAMS_TTL_MS) void this.loadParams().catch(() => undefined);
    return Promise.resolve(p.value);
  }

  // ---------------------------------------------------------------- freshness

  private freshCurve(ta: TokenAddress): CurveSnapshot | null {
    const c = this.curves.get(ta);
    if (!c || !c.value.initialRealToken) return null;
    // a completed curve is final; a live one behind our own fills is re-read
    if (this.behind.has(ta) && !c.value.complete) return null;
    if (this.liveTokens.has(ta) || this.now() - c.at < this.ttlMs) return c.value;
    return null;
  }

  private poolFresh(id: number): boolean {
    const p = this.pools.get(id);
    if (!p) return false;
    const side = taFromDenom(p.value.denom0) ?? taFromDenom(p.value.denom1);
    if (side && this.behind.has(side)) return false;
    return this.livePools.has(id) || this.now() - p.at < this.ttlMs;
  }

  /** Venue a trade of this token takes right now, from what is known ('curve' until graduation). */
  venueOf(ta: TokenAddress): 'curve' | 'amm' | null {
    const c = this.curves.get(ta)?.value;
    if (!c) return null;
    return c.complete ? 'amm' : 'curve';
  }

  /** Whether a quote for this token would run without the network. */
  isWarm(ta: TokenAddress): boolean {
    const c = this.curves.get(ta)?.value;
    if (!c) return false;
    if (!c.complete) return this.freshCurve(ta) !== null;
    const listedAt = this.tokenPools.get(`t/${ta}`);
    const ids = this.poolIdsOf(`t/${ta}`);
    return listedAt !== undefined && ids.length > 0 && ids.every((id) => this.poolFresh(id));
  }

  // ---------------------------------------------------------------- warm-up

  private once(key: string, fn: () => Promise<void>): Promise<void> {
    const cur = this.inflight.get(key);
    if (cur) return cur;
    const p = fn().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private loadCurve(ta: TokenAddress): Promise<void> {
    return this.once(`curve:${ta}`, async () => {
      const r = await this.client.getCurve(ta);
      if (!r) {
        // not a launchpad token: trades go through pools only
        this.curves.set(ta, {
          value: {
            ta,
            vQuote: '0',
            vToken: '0',
            rQuote: '0',
            rToken: '0',
            initialRealToken: '0',
            complete: true,
          },
          at: this.now(),
        });
        return;
      }
      const c = r.curve;
      // a live curve is the venue: this read is the catch-up (pools catch up a graduated one)
      if (!c.complete) this.caughtUp(ta);
      this.initialReal.set(ta, c.initialRealToken);
      this.curves.set(ta, {
        value: {
          ta,
          vQuote: c.vQuote,
          vToken: c.vToken,
          rQuote: c.rQuote,
          rToken: c.rToken,
          initialRealToken: c.initialRealToken,
          complete: c.complete,
        },
        at: this.now(),
      });
    });
  }

  private loadPools(denom: string): Promise<void> {
    return this.once(`pools:${denom}`, async () => {
      const list = await this.client.getPoolsByDenom(denom);
      const at = this.now();
      for (const p of list) {
        this.pools.set(Number(p.id), {
          value: {
            id: Number(p.id),
            denom0: p.denom0,
            denom1: p.denom1,
            reserve0: p.reserve0,
            reserve1: p.reserve1,
            feeBps: p.feeBps,
          },
          at,
        });
      }
      this.tokenPools.set(denom, at);
      const ta = taFromDenom(denom);
      // a graduated token trades in its pools only: their chain read is the catch-up
      if (ta && this.curves.get(ta)?.value.complete) this.caughtUp(ta);
    });
  }

  private caughtUp(ta: TokenAddress): void {
    this.behind.delete(ta);
  }

  /**
   * Makes the next quote of this token network-free: router params, the curve (or, once graduated,
   * the token's pools). A no-op when everything is fresh. A live curve whose `initial_real_token` is
   * only derived gets the exact value from chain in the background.
   */
  async warm(ta: TokenAddress): Promise<void> {
    await this.getParams();
    const known = this.curves.get(ta)?.value;
    if (known && !known.initialRealToken) {
      const derived = this.deriveInitialReal(known);
      if (derived)
        this.curves.set(ta, {
          value: { ...known, initialRealToken: derived },
          at: this.curves.get(ta)?.at ?? this.now(),
        });
    }
    if (!this.freshCurve(ta)) {
      // a graduated curve never changes again: no need to re-read it (its pools are below)
      if (!(known?.complete && this.initialReal.has(ta))) await this.loadCurve(ta);
    } else if (!this.initialReal.has(ta)) {
      void this.loadCurve(ta).catch(() => undefined);
    }
    const c = this.curves.get(ta)?.value;
    if (c?.complete) {
      const denom = `t/${ta}`;
      const ids = this.poolIdsOf(denom);
      if (!this.tokenPools.has(denom) || ids.length === 0 || !ids.every((id) => this.poolFresh(id)))
        await this.loadPools(denom);
    }
  }

  private poolIdsOf(denom: string): number[] {
    const out: number[] = [];
    for (const [id, p] of this.pools)
      if (p.value.denom0 === denom || p.value.denom1 === denom) out.push(id);
    return out;
  }

  // ---------------------------------------------------------------- RouterSource

  async getCurve(ta: string): Promise<CurveSnapshot | null> {
    const fresh = this.freshCurve(ta);
    if (fresh) return fresh;
    await this.loadCurve(ta);
    const c = this.curves.get(ta)?.value ?? null;
    return c && c.initialRealToken !== '0' ? c : c?.complete ? null : c;
  }

  /**
   * Pools of a denom from memory. For a token denom, a missing or stale list is read from chain;
   * for the native denom only the pools already known are returned (the terminal only trades
   * DEGEN ↔ token, so the token side lists every direct pool the router needs).
   */
  async getPoolsByDenom(denom: string): Promise<PoolSnapshot[]> {
    if (denom !== DENOM.base && taFromDenom(denom)) {
      const ids = this.poolIdsOf(denom);
      if (!this.tokenPools.has(denom) || !ids.every((id) => this.poolFresh(id)))
        await this.loadPools(denom);
    }
    return this.poolIdsOf(denom).map((id) => (this.pools.get(id) as Timed<PoolSnapshot>).value);
  }
}
