/**
 * Postgres (postgres.js). numeric stays a string (exact amounts and prices), int8 becomes a JS
 * number (heights, counts and ids fit 2^53), timestamptz is a Date.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

export type Sql = postgres.Sql;
export type TxSql = postgres.TransactionSql;
/** A connection or a transaction: queries work the same on both. */
export type Db = Sql | TxSql;

export interface DbOptions {
  max?: number;
  /** Statement timeout in ms (0 = none). */
  statementTimeoutMs?: number;
  appName?: string;
}

export function connect(url: string, opts: DbOptions = {}): Sql {
  return postgres(url, {
    max: opts.max ?? 10,
    idle_timeout: 30,
    connect_timeout: 10,
    onnotice: () => {},
    connection: {
      application_name: opts.appName ?? 'degen',
      ...(opts.statementTimeoutMs ? { statement_timeout: opts.statementTimeoutMs } : {}),
    },
    types: {
      int8: {
        to: 20,
        from: [20],
        serialize: (v: number | bigint | string) => String(v),
        parse: (v: string) => Number(v),
      },
    },
  });
}

/**
 * Folder with NNNN_*.sql files: DEGEN_MIGRATIONS_DIR (docker images), else services/shared/migrations
 * found from the source file (src/db.ts) or from a bundle in services/<svc>/dist/main.js.
 */
export function migrationsDir(): string {
  const env = process.env.DEGEN_MIGRATIONS_DIR;
  if (env) return env;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', 'migrations'),
    join(here, '..', '..', 'shared', 'migrations'),
  ];
  return candidates.find((d) => existsSync(d)) ?? join(here, '..', 'migrations');
}

/**
 * Applies pending migrations in order, each in its own transaction, under an advisory lock so two
 * processes (indexer and API) starting together do not race. Files are idempotent as well.
 */
export async function migrate(sql: Sql, dir = migrationsDir()): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('degen:migrations'))`;
    await tx`create table if not exists schema_migrations (
      version text primary key, applied_at timestamptz not null default now())`;
    const done = new Set(
      (await tx<{ version: string }[]>`select version from schema_migrations`).map(
        (r) => r.version,
      ),
    );
    for (const f of files) {
      if (done.has(f)) continue;
      const text = await readFile(join(dir, f), 'utf8');
      await tx.unsafe(text);
      await tx`insert into schema_migrations (version) values (${f})`;
      applied.push(f);
    }
  });
  return applied;
}

/** Numeric/int8 column value → bigint (amounts). */
export const big = (v: string | number | bigint | null | undefined): bigint =>
  v === null || v === undefined ? 0n : typeof v === 'bigint' ? v : BigInt(v);

/** Date | null → unix ms | null. */
export const ms = (d: Date | null | undefined): number | null => (d ? d.getTime() : null);
