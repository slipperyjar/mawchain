/**
 * In-process caches that survive between blocks (token registry, balances, address meta, pools)
 * and the per-block working state. Caches only ever hold committed values: the processor commits
 * the block's overlay into them after the DB transaction commits and drops everything on failure.
 */
import { DENOM } from '@degen/config';
import { isModuleAddress, type Db } from '@degen/service-shared';

export interface TokenInfo {
  ta: string;
  denom: string;
  symbol: string;
  decimals: number;
  creator: string | null;
  origin: string;
  createdHeight: number;
  totalSupply: bigint;
  bundlers: string[];
}

export interface PoolInfo {
  id: number;
  denom0: string;
  denom1: string;
  reserve0: bigint;
  reserve1: bigint;
  totalShares: bigint;
  feeBps: number;
}

export interface MetaInfo {
  firstFunder: string | null;
}

/** Bounded map: re-inserting on touch keeps hot keys, the oldest are evicted. */
export class Lru<K, V> {
  private readonly map = new Map<K, V>();
  constructor(private readonly cap: number) {}
  get(k: K): V | undefined {
    const v = this.map.get(k);
    if (v !== undefined) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  has(k: K): boolean {
    return this.map.has(k);
  }
  set(k: K, v: V): void {
    this.map.delete(k);
    this.map.set(k, v);
    if (this.map.size > this.cap) {
      const first = this.map.keys().next();
      if (!first.done) this.map.delete(first.value);
    }
  }
  clear(): void {
    this.map.clear();
  }
  get size(): number {
    return this.map.size;
  }
}

export class Caches {
  tokens = new Map<string, TokenInfo>(); // by denom
  pools = new Map<number, PoolInfo>();
  balances = new Lru<string, bigint>(500_000); // `${address}|${denom}`
  meta = new Lru<string, MetaInfo>(500_000);
  partitions = new Set<string>();
  /** risk.sniperBlocks from the `config` table (TUNE) */
  sniperBlocks = 2;
  loaded = false;

  async load(db: Db): Promise<void> {
    this.tokens.clear();
    this.pools.clear();
    this.balances.clear();
    this.meta.clear();
    const tokens = await db<
      Array<{
        ta: string;
        denom: string;
        symbol: string;
        decimals: number;
        creator: string | null;
        origin: string;
        created_height: number;
        total_supply: string;
        bundlers: string[];
      }>
    >`select ta, denom, symbol, decimals, creator, origin, created_height, total_supply, bundlers from tokens`;
    for (const t of tokens)
      this.tokens.set(t.denom, {
        ta: t.ta,
        denom: t.denom,
        symbol: t.symbol,
        decimals: t.decimals,
        creator: t.creator,
        origin: t.origin,
        createdHeight: t.created_height,
        totalSupply: BigInt(t.total_supply),
        bundlers: t.bundlers,
      });
    const pools = await db<
      Array<{
        id: number;
        denom0: string;
        denom1: string;
        reserve0: string;
        reserve1: string;
        total_shares: string;
        fee_bps: number;
      }>
    >`select id, denom0, denom1, reserve0, reserve1, total_shares, fee_bps from pools`;
    for (const p of pools)
      this.pools.set(p.id, {
        id: p.id,
        denom0: p.denom0,
        denom1: p.denom1,
        reserve0: BigInt(p.reserve0),
        reserve1: BigInt(p.reserve1),
        totalShares: BigInt(p.total_shares),
        feeBps: p.fee_bps,
      });
    const [risk] = await db<
      Array<{ value: { sniperBlocks?: number } }>
    >`select value from config where key = 'risk'`;
    const sb = Number(risk?.value?.sniperBlocks);
    this.sniperBlocks = Number.isInteger(sb) && sb >= 0 ? sb : 2;
    this.loaded = true;
  }

  /** Decimals of a denom (native, tokens), null when unknown. */
  decimalsOf(denom: string): number | null {
    if (denom === DENOM.base) return DENOM.exponent;
    return this.tokens.get(denom)?.decimals ?? null;
  }

  invalidate(): void {
    this.loaded = false;
    this.partitions.clear();
  }
}

export const balKey = (address: string, denom: string) => `${address}|${denom}`;

/** Balances and address meta of one block: reads fall through to the caches and the DB. */
export class WorkingSet {
  readonly balances = new Map<string, bigint>();
  readonly changedBalances = new Set<string>();
  readonly meta = new Map<string, MetaInfo>();
  readonly newMeta = new Map<string, { firstFunder: string | null }>();

  constructor(
    private readonly db: Db,
    private readonly caches: Caches,
  ) {}

  /** Loads the balances and meta the block will touch, in two queries. */
  async prefetch(pairs: Iterable<[string, string]>, addresses: Iterable<string>): Promise<void> {
    const missA: string[] = [];
    const missD: string[] = [];
    for (const [a, d] of pairs) {
      const k = balKey(a, d);
      if (this.balances.has(k)) continue;
      const c = this.caches.balances.get(k);
      if (c !== undefined) this.balances.set(k, c);
      else {
        missA.push(a);
        missD.push(d);
      }
    }
    if (missA.length) {
      const rows = await this.db<Array<{ address: string; denom: string; amount: string }>>`
        select b.address, b.denom, b.amount from balances b
        join unnest(${missA}::text[], ${missD}::text[]) as k(address, denom)
          on b.address = k.address and b.denom = k.denom`;
      const found = new Map(rows.map((r) => [balKey(r.address, r.denom), BigInt(r.amount)]));
      for (let i = 0; i < missA.length; i++) {
        const k = balKey(missA[i] as string, missD[i] as string);
        this.balances.set(k, found.get(k) ?? 0n);
      }
    }
    const missM: string[] = [];
    for (const a of new Set(addresses)) {
      if (this.meta.has(a)) continue;
      const c = this.caches.meta.get(a);
      if (c) this.meta.set(a, c);
      else missM.push(a);
    }
    if (missM.length) {
      const rows = await this.db<Array<{ address: string; first_funder: string | null }>>`
        select address, first_funder from address_meta where address = any(${missM}::text[])`;
      for (const r of rows) this.meta.set(r.address, { firstFunder: r.first_funder });
    }
  }

  async balance(address: string, denom: string): Promise<bigint> {
    const k = balKey(address, denom);
    const v = this.balances.get(k);
    if (v !== undefined) return v;
    const c = this.caches.balances.get(k);
    if (c !== undefined) {
      this.balances.set(k, c);
      return c;
    }
    const [row] = await this.db<Array<{ amount: string }>>`
      select amount from balances where address = ${address} and denom = ${denom}`;
    const amount = row ? BigInt(row.amount) : 0n;
    this.balances.set(k, amount);
    return amount;
  }

  async add(address: string, denom: string, delta: bigint): Promise<void> {
    const k = balKey(address, denom);
    const cur = await this.balance(address, denom);
    this.balances.set(k, cur + delta);
    this.changedBalances.add(k);
  }

  /** Meta of a known address, null when the address was never seen. */
  async getMeta(address: string): Promise<MetaInfo | null> {
    const m = this.meta.get(address);
    if (m) return m;
    const c = this.caches.meta.get(address);
    if (c) {
      this.meta.set(address, c);
      return c;
    }
    const [row] = await this.db<Array<{ first_funder: string | null }>>`
      select first_funder from address_meta where address = ${address}`;
    if (!row) return null;
    const info = { firstFunder: row.first_funder };
    this.meta.set(address, info);
    return info;
  }

  /** Records the first appearance of an address (first funder only for wallets). */
  async see(address: string, funder: string | null): Promise<void> {
    if (!address || (await this.getMeta(address))) return;
    const info = {
      firstFunder: funder && funder !== address && !isModuleAddress(address) ? funder : null,
    };
    this.meta.set(address, info);
    this.newMeta.set(address, info);
  }

  commit(): void {
    for (const k of this.changedBalances) {
      const v = this.balances.get(k);
      if (v !== undefined) this.caches.balances.set(k, v);
    }
    for (const [a, m] of this.meta) this.caches.meta.set(a, m);
  }
}
