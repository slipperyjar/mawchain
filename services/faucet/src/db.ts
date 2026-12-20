/**
 * Faucet storage (P09 §2): schema `faucet` in the Postgres shared with the indexer and the API.
 * Migrations come from services/faucet/migrations (DEGEN_FAUCET_MIGRATIONS_DIR in the image) and are
 * tracked in `faucet.schema_migrations`, separate from the indexer's own table.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FaucetClaim, FaucetClaimStatus } from '@degen/types';
import type { Db, Sql } from '@degen/service-shared';

export function faucetMigrationsDir(): string {
  const env = process.env.DEGEN_FAUCET_MIGRATIONS_DIR;
  if (env) return env;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, '..', 'migrations'), join(here, '..', '..', 'migrations')];
  return candidates.find((d) => existsSync(d)) ?? join(here, '..', 'migrations');
}

/** Applies pending faucet migrations under an advisory lock (two replicas may start together). */
export async function migrateFaucet(sql: Sql, dir = faucetMigrationsDir()): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('degen:faucet:migrations'))`;
    await tx`create schema if not exists faucet`;
    await tx`create table if not exists faucet.schema_migrations (
      version text primary key, applied_at timestamptz not null default now())`;
    const done = new Set(
      (await tx<{ version: string }[]>`select version from faucet.schema_migrations`).map(
        (r) => r.version,
      ),
    );
    for (const f of files) {
      if (done.has(f)) continue;
      await tx.unsafe(await readFile(join(dir, f), 'utf8'));
      await tx`insert into faucet.schema_migrations (version) values (${f})`;
      applied.push(f);
    }
  });
  return applied;
}

export type ClaimRowStatus = FaucetClaimStatus | 'sending';

export interface ClaimRow {
  id: string;
  address: string;
  x_user_id: string | null;
  ip: string;
  amount: string;
  bonus: boolean;
  status: ClaimRowStatus;
  attempts: number;
  solo: boolean;
  tx_hash: string | null;
  height: number | null;
  error: string | null;
  sent_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** DTO of 02 §3.1: the internal `sending` state is reported as `queued`. */
export function claimFromRow(r: ClaimRow): FaucetClaim {
  return {
    id: r.id,
    address: r.address,
    amount: r.amount,
    bonus: r.bonus,
    status: r.status === 'sending' ? 'queued' : r.status,
    txHash: r.status === 'sending' ? null : r.tx_hash,
    height: r.height,
    error: r.error,
    createdAt: r.created_at.getTime(),
    updatedAt: r.updated_at.getTime(),
  };
}

export async function getClaim(db: Db, id: string): Promise<ClaimRow | null> {
  const [r] = await db<ClaimRow[]>`select * from faucet.claims where id = ${id}`;
  return r ?? null;
}

export async function lastClaimOf(db: Db, address: string): Promise<ClaimRow | null> {
  const [r] = await db<ClaimRow[]>`
    select * from faucet.claims where address = ${address} order by created_at desc limit 1`;
  return r ?? null;
}

export async function queueSize(db: Db): Promise<number> {
  const [r] = await db<Array<{ n: number }>>`
    select count(*)::int as n from faucet.claims where status in ('queued', 'sending')`;
  return r?.n ?? 0;
}
