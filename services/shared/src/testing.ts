/**
 * Integration-test helpers (vitest). Every suite (package) gets its own database
 * `<TEST_DATABASE_URL db>_<suite>` and its own Redis DB index (base index + suite offset), so turbo
 * can run the indexer and API suites in parallel. Without the variables the integration suites are
 * skipped locally; in CI (`CI` set) a missing variable fails the run instead of silently skipping.
 */
import { Redis } from 'ioredis';
import { connect, migrate, type Sql } from './db.ts';

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? '';
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? '';
export const hasIntegrationEnv = TEST_DB_URL !== '' && TEST_REDIS_URL !== '';

if (!hasIntegrationEnv && process.env.CI) {
  throw new Error('CI must set TEST_DATABASE_URL and TEST_REDIS_URL for the integration tests');
}

/** Test suites that touch Postgres/Redis; the value is the Redis DB offset. */
const SUITES = { indexer: 0, api: 1, faucet: 2, bridge: 3 } as const;
export type TestSuite = keyof typeof SUITES;

/** TEST_DATABASE_URL with the database name suffixed by the suite. */
export function testDbUrl(suite: TestSuite): string {
  const u = new URL(TEST_DB_URL);
  const base = decodeURIComponent(u.pathname.replace(/^\//, '')) || 'postgres';
  u.pathname = `/${encodeURIComponent(`${base}_${suite}`)}`;
  return u.toString();
}

/** TEST_REDIS_URL with the DB index moved by the suite offset (base index from the URL path). */
export function testRedisUrl(suite: TestSuite): string {
  const u = new URL(TEST_REDIS_URL);
  const base = Number.parseInt(u.pathname.replace(/^\//, '') || '0', 10);
  if (!Number.isInteger(base) || base < 0) throw new Error('TEST_REDIS_URL: bad DB index');
  u.pathname = `/${base + SUITES[suite]}`;
  return u.toString();
}

export async function ensureDatabase(suite: TestSuite): Promise<void> {
  const name = decodeURIComponent(new URL(testDbUrl(suite)).pathname.slice(1));
  const admin = connect(TEST_DB_URL, { max: 1, appName: 'degen-test-admin' });
  try {
    const rows = await admin<{ n: number }[]>`
      select count(*)::int as n from pg_database where datname = ${name}`;
    if (rows[0]?.n === 0) {
      await admin
        .unsafe(`create database "${name.replace(/"/g, '""')}"`)
        .catch((err: { code?: string }) => {
          // 42P04 duplicate_database: another worker created it first.
          if (err.code !== '42P04') throw err;
        });
    }
  } finally {
    await admin.end();
  }
}

/** The suite database with the public schema dropped, recreated and fully migrated. */
export async function freshDb(suite: TestSuite): Promise<Sql> {
  await ensureDatabase(suite);
  const sql = connect(testDbUrl(suite), { max: 8, appName: 'degen-test' });
  await sql.unsafe('drop schema if exists public cascade; create schema public;');
  await migrate(sql);
  return sql;
}

/** The suite Redis DB, flushed. */
export async function freshRedis(suite: TestSuite): Promise<Redis> {
  const redis = new Redis(testRedisUrl(suite), { maxRetriesPerRequest: 3, lazyConnect: false });
  await redis.flushdb();
  return redis;
}
