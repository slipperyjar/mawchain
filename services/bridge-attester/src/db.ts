/**
 * Attester storage: schema `bridge` in Postgres. Migrations come from services/bridge-attester/migrations
 * (DEGEN_BRIDGE_MIGRATIONS_DIR in the image), tracked in `bridge.schema_migrations`. Every row is keyed by the
 * attester's operator address.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from '@degen/service-shared';

export function bridgeMigrationsDir(): string {
  const env = process.env.DEGEN_BRIDGE_MIGRATIONS_DIR;
  if (env) return env;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, '..', 'migrations'), join(here, '..', '..', 'migrations')];
  return candidates.find((d) => existsSync(d)) ?? join(here, '..', 'migrations');
}

/** Applies pending migrations under an advisory lock (attesters sharing a database may start together). */
export async function migrateBridge(sql: Sql, dir = bridgeMigrationsDir()): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('degen:bridge:migrations'))`;
    await tx`create schema if not exists bridge`;
    await tx`create table if not exists bridge.schema_migrations (
      version text primary key, applied_at timestamptz not null default now())`;
    const done = new Set(
      (await tx<{ version: string }[]>`select version from bridge.schema_migrations`).map(
        (r) => r.version,
      ),
    );
    for (const f of files) {
      if (done.has(f)) continue;
      await tx.unsafe(await readFile(join(dir, f), 'utf8'));
      await tx`insert into bridge.schema_migrations (version) values (${f})`;
      applied.push(f);
    }
  });
  return applied;
}

export interface Rejection {
  chain: string;
  originTxId: string;
  eventIndex: number;
  originAsset: string;
  amount: bigint;
  recipient: string;
  depositNonce: bigint;
  reason: string;
}

/** The attester's rows in schema `bridge`. */
export class Store {
  constructor(
    private readonly sql: Sql,
    readonly attester: string,
  ) {}

  async cursor(name: string): Promise<string | null> {
    const rows = await this.sql<{ value: string }[]>`
      select value from bridge.cursors where attester = ${this.attester} and name = ${name}`;
    return rows[0]?.value ?? null;
  }

  async setCursor(name: string, value: string): Promise<void> {
    await this.sql`
      insert into bridge.cursors (attester, name, value) values (${this.attester}, ${name}, ${value})
      on conflict (attester, name) do update set value = excluded.value, updated_at = now()`;
  }

  async reject(r: Rejection): Promise<void> {
    await this.sql`
      insert into bridge.inbound_rejections
        (attester, chain, origin_tx_id, event_index, origin_asset, amount, recipient, deposit_nonce, reason)
      values (${this.attester}, ${r.chain}, ${r.originTxId}, ${r.eventIndex}, ${r.originAsset},
              ${r.amount.toString()}, ${r.recipient}, ${r.depositNonce.toString()}, ${r.reason})
      on conflict (attester, chain, origin_tx_id, event_index)
      do update set reason = excluded.reason, attempts = bridge.inbound_rejections.attempts + 1, last_at = now()`;
  }

  async rejections(limit = 100): Promise<Rejection[]> {
    const rows = await this.sql<
      Array<{
        chain: string;
        origin_tx_id: string;
        event_index: number;
        origin_asset: string;
        amount: string;
        recipient: string;
        deposit_nonce: string;
        reason: string;
      }>
    >`select chain, origin_tx_id, event_index, origin_asset, amount::text, recipient, deposit_nonce::text, reason
      from bridge.inbound_rejections where attester = ${this.attester}
      order by first_at limit ${limit}`;
    return rows.map((r) => ({
      chain: r.chain,
      originTxId: r.origin_tx_id,
      eventIndex: r.event_index,
      originAsset: r.origin_asset,
      amount: BigInt(r.amount),
      recipient: r.recipient,
      depositNonce: BigInt(r.deposit_nonce),
      reason: r.reason,
    }));
  }

  async clearRejection(chain: string, originTxId: string, eventIndex: number): Promise<void> {
    await this.sql`
      delete from bridge.inbound_rejections where attester = ${this.attester}
        and chain = ${chain} and origin_tx_id = ${originTxId} and event_index = ${eventIndex}`;
  }

  async rejectionCount(): Promise<number> {
    const rows = await this.sql<{ n: number }[]>`
      select count(*)::int as n from bridge.inbound_rejections where attester = ${this.attester}`;
    return rows[0]?.n ?? 0;
  }

  /** Relay state of a withdrawal: attempts so far and when the next try is allowed. */
  async relay(id: bigint): Promise<{ attempts: number; nextAt: Date; done: boolean } | null> {
    const rows = await this.sql<{ attempts: number; next_at: Date; done_at: Date | null }[]>`
      select attempts, next_at, done_at from bridge.relays
      where attester = ${this.attester} and outbound_id = ${id.toString()}`;
    const r = rows[0];
    return r ? { attempts: r.attempts, nextAt: r.next_at, done: r.done_at !== null } : null;
  }

  async relayFailed(id: bigint, chain: string, error: string, nextAt: Date): Promise<void> {
    await this.sql`
      insert into bridge.relays (attester, outbound_id, chain, attempts, last_error, next_at)
      values (${this.attester}, ${id.toString()}, ${chain}, 1, ${error.slice(0, 1000)}, ${nextAt})
      on conflict (attester, outbound_id) do update set attempts = bridge.relays.attempts + 1,
        last_error = excluded.last_error, next_at = excluded.next_at`;
  }

  async relayDone(id: bigint, chain: string, tx: string | null): Promise<void> {
    await this.sql`
      insert into bridge.relays (attester, outbound_id, chain, tx, done_at)
      values (${this.attester}, ${id.toString()}, ${chain}, ${tx}, now())
      on conflict (attester, outbound_id) do update set tx = coalesce(excluded.tx, bridge.relays.tx),
        done_at = now()`;
  }

  async recordReconcile(r: {
    chain: string;
    originAsset: string;
    ta: string;
    supply: bigint;
    locked: bigint;
    ok: boolean;
    paused: boolean;
  }): Promise<void> {
    await this.sql`
      insert into bridge.reconciliations (attester, chain, origin_asset, ta, supply, locked, ok, paused)
      values (${this.attester}, ${r.chain}, ${r.originAsset}, ${r.ta}, ${r.supply.toString()},
              ${r.locked.toString()}, ${r.ok}, ${r.paused})`;
  }
}
