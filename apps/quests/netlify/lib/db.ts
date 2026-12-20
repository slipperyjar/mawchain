/**
 * Postgres client of the functions: one small pool per warm function instance, reused across
 * invocations. `prepare: false` because the Supabase transaction pooler (Supavisor, port 6543)
 * does not keep prepared statements between transactions.
 */
import postgres from 'postgres';

export type Sql = postgres.Sql;

let shared: { url: string; sql: Sql } | null = null;

export function connect(url: string): Sql {
  if (shared?.url === url) return shared.sql;
  const sql = postgres(url, {
    max: 2,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    transform: { undefined: null },
    onnotice: () => undefined,
  });
  shared = { url, sql };
  return sql;
}

/** int8 (`bigint`, `count(*)`) arrives as a string; points and counts stay far below 2^53. */
export const num = (v: bigint | number | string | null | undefined): number =>
  v === null || v === undefined ? 0 : Number(v);
