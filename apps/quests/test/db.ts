/**
 * Test database of the quests suite: `<TEST_DATABASE_URL db>_quests`, rebuilt from the migrations
 * for every file. Without TEST_DATABASE_URL the database suites are skipped locally; in CI a missing
 * variable fails the run instead.
 */
import postgres from 'postgres';
import { migrate } from '../tools/migrate.ts';

export const TEST_DB_URL = process.env['TEST_DATABASE_URL'] ?? '';
export const hasDb = TEST_DB_URL !== '';
if (!hasDb && process.env['CI']) throw new Error('CI must set TEST_DATABASE_URL');

export function questsDbUrl(): string {
  const u = new URL(TEST_DB_URL);
  const base = decodeURIComponent(u.pathname.replace(/^\//, '')) || 'postgres';
  u.pathname = `/${encodeURIComponent(`${base}_quests`)}`;
  return u.toString();
}

export type Sql = postgres.Sql;

/** A clean, fully migrated quests database (public schema dropped and recreated). */
export async function freshDb(): Promise<Sql> {
  const name = decodeURIComponent(new URL(questsDbUrl()).pathname.slice(1));
  const admin = postgres(TEST_DB_URL, { max: 1, onnotice: () => undefined });
  try {
    const [r] = await admin<Array<{ n: number }>>`
      select count(*)::int as n from pg_database where datname = ${name}`;
    if (r?.n === 0)
      await admin
        .unsafe(`create database "${name.replace(/"/g, '""')}"`)
        .catch((e: { code?: string }) => {
          if (e.code !== '42P04') throw e;
        });
  } finally {
    await admin.end();
  }
  const sql = postgres(questsDbUrl(), { max: 4, prepare: false, onnotice: () => undefined });
  await sql.unsafe(
    'drop schema if exists public cascade; create schema public; grant all on schema public to public;',
  );
  await migrate(sql, () => undefined);
  return sql;
}

/** bech32 test addresses (20 zero-ish bytes with a varying last byte), valid for the profile check. */
export { addr } from './fixtures.ts';
