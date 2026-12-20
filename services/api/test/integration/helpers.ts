/** Shared setup of the API integration tests: replayed e2e fixture + an app with test deps. */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { signAdr036 } from '@degen/sdk/auth';
import { createLogger, loadApiEnv, type ApiEnv, type Redis, type Sql } from '@degen/service-shared';
import { freshDb, freshRedis, testDbUrl, testRedisUrl } from '@degen/service-shared/testing';
import { readFixture, replayFixture, type ReplayResult } from '@degen/service-indexer/fixture';
import { buildApp, type App } from '../../src/app.ts';
import type { Deps } from '../../src/context.ts';
import { MemoryMediaStore } from '../../src/media.ts';
import { createApiMetrics } from '../../src/metrics.ts';
import { originChecker } from '../../src/origin.ts';

export interface TestKey {
  name: string;
  privKeyHex: string;
  pubKey: string;
  address: string;
}

export async function testKeys(): Promise<TestKey[]> {
  const p = fileURLToPath(
    new URL('../../../../packages/config/vectors/adr036.json', import.meta.url),
  );
  return JSON.parse(await readFile(p, 'utf8')) as TestKey[];
}

export const ORIGIN = 'http://localhost:5174';
export const INTERNAL_TOKEN = 'integration-internal-token-0123456789';

export interface Ctx {
  sql: Sql;
  redis: Redis;
  app: App;
  deps: Deps;
  replay: ReplayResult;
  media: MemoryMediaStore;
  fetchCalls: Array<{ url: string; init?: RequestInit }>;
  fakeFetch: { handler: (url: string, init?: RequestInit) => Promise<Response> };
}

export async function setup(envOver: Record<string, string> = {}): Promise<Ctx> {
  process.env.DEGEN_ENV = 'local';
  const sql = await freshDb('api');
  const redis = await freshRedis('api');
  const replay = await replayFixture(sql, redis, await readFixture('e2e'));
  const keys = await testKeys();
  const env: ApiEnv = loadApiEnv({
    DATABASE_URL: testDbUrl('api'),
    REDIS_URL: testRedisUrl('api'),
    SESSION_SECRET: 'integration-session-secret-0123456789abcdef',
    INTERNAL_TOKEN,
    X_CLIENT_ID: 'test-client',
    X_CLIENT_SECRET: 'test-secret',
    MODERATORS: keys[0]?.address ?? '',
    REST_URL: 'http://127.0.0.1:1',
    RATE_LIMIT_PER_SECOND: '100000',
    RATE_LIMIT_PER_MINUTE: '1000000',
    ...envOver,
  });
  const media = new MemoryMediaStore();
  const fetchCalls: Ctx['fetchCalls'] = [];
  const fakeFetch: Ctx['fakeFetch'] = { handler: async () => new Response('{}', { status: 500 }) };
  const deps: Deps = {
    sql,
    redis,
    env,
    log: createLogger('api-test', 'silent'),
    metrics: createApiMetrics(),
    media,
    isAllowedOrigin: originChecker(env),
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({ url: String(url), init });
      return fakeFetch.handler(String(url), init);
    }) as typeof fetch,
  };
  const app = await buildApp(deps);
  await app.ready();
  return { sql, redis, app, deps, replay, media, fetchCalls, fakeFetch };
}

export async function teardown(c: Ctx | undefined): Promise<void> {
  if (!c) return;
  await c.app.close();
  await c.sql.end();
  await c.redis.quit();
}

/** Full ADR-036 sign-in; returns the session cookie (`degen_session=…`). */
export async function signIn(c: Ctx, key: TestKey, origin = ORIGIN): Promise<string> {
  const n = await c.app.inject({
    method: 'POST',
    url: '/v1/auth/nonce',
    headers: { origin },
    payload: { address: key.address },
  });
  if (n.statusCode !== 200) throw new Error(`nonce: ${n.statusCode} ${n.body}`);
  const { nonce, message } = n.json() as { nonce: string; message: string };
  const signatureBase64 = signAdr036(
    new Uint8Array(Buffer.from(key.privKeyHex, 'hex')),
    key.address,
    message,
  );
  const v = await c.app.inject({
    method: 'POST',
    url: '/v1/auth/verify',
    headers: { origin },
    payload: { address: key.address, pubKey: key.pubKey, signatureBase64, nonce },
  });
  if (v.statusCode !== 200) throw new Error(`verify: ${v.statusCode} ${v.body}`);
  const set = String(v.headers['set-cookie']);
  return set.split(';')[0] as string;
}
