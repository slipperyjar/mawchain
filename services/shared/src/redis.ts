/**
 * Redis: pub/sub fan-out of WS messages, per-channel `seq` (02 §4), short-lived candles (1s/15s),
 * dirty sets between the ingester and the stats worker, rate limits and revoked sessions.
 */
import { Redis, type Result } from 'ioredis';
import type { WsChannel } from '@degen/types';

export { Redis };

export function connectRedis(url: string, name = 'degen'): Redis {
  return new Redis(url, {
    connectionName: name,
    maxRetriesPerRequest: 3,
    enableAutoPipelining: true,
    lazyConnect: false,
  });
}

export const KEYS = {
  /** Pub/sub channel of a WS channel. */
  pubsub: (ch: string) => `ws:${ch}`,
  /** Monotonic seq of a WS channel (02 §4). */
  seq: (ch: string) => `ws:seq:${ch}`,
  /** 1s / 15s candles (sorted set by bucket start). */
  candles: (subject: string, tf: '1s' | '15s') => `candles:${subject}:${tf}`,
  dirtyTokens: 'indexer:dirty:tokens',
  dirtyPools: 'indexer:dirty:pools',
  dirtyCollections: 'indexer:dirty:collections',
  newTokens: 'indexer:new:tokens',
  indexerHeight: 'indexer:height',
  chainHeight: 'chain:height',
  /** Last NetworkStatus computed by the stats worker (the API adds `service`). */
  statusLatest: 'status:latest',
  /** Staking pool, supply and bridge pause flag polled from chain REST. */
  chainInfo: 'chain:info',
  revokedSession: (sig: string) => `session:revoked:${sig}`,
  rate: (bucket: string, key: string, window: number) => `rl:${bucket}:${key}:${window}`,
  lock: (name: string) => `lock:${name}`,
  /** MarketStats cache of GET /v1/stats/market (P12). */
  marketStats: 'api:market-stats',
} as const;

/** Short-lived candles are kept this long (02 §3: `1s` and `15s` — last 30 minutes). */
export const SHORT_CANDLES_TTL_MS = 30 * 60_000;

/**
 * INCR the channel seq and PUBLISH the ready frame in one atomic step, so subscribers on every API
 * instance see the same seq order. ARGV: channel JSON, ts, data JSON. Returns the seq.
 */
const PUBLISH_LUA = `
local seq = redis.call('INCR', KEYS[1])
local frame = '{"ch":' .. ARGV[1] .. ',"seq":' .. seq .. ',"ts":' .. ARGV[2] .. ',"data":' .. ARGV[3] .. '}'
redis.call('PUBLISH', KEYS[2], frame)
return seq
`;

export interface WsPublish {
  ch: WsChannel;
  data: unknown;
}

declare module 'ioredis' {
  interface RedisCommander<Context> {
    degenPublish(
      seqKey: string,
      channelKey: string,
      chJson: string,
      ts: string,
      dataJson: string,
    ): Result<number, Context>;
  }
}

function ensureScript(redis: Redis): void {
  if (typeof (redis as unknown as { degenPublish?: unknown }).degenPublish === 'function') return;
  redis.defineCommand('degenPublish', { numberOfKeys: 2, lua: PUBLISH_LUA });
}

/** Publishes WS messages in one pipeline; returns how many were sent. */
export async function publishWs(
  redis: Redis,
  msgs: readonly WsPublish[],
  ts = Date.now(),
): Promise<number> {
  if (msgs.length === 0) return 0;
  ensureScript(redis);
  const p = redis.pipeline();
  for (const m of msgs) {
    p.degenPublish(
      KEYS.seq(m.ch),
      KEYS.pubsub(m.ch),
      JSON.stringify(m.ch),
      String(ts),
      JSON.stringify(m.data),
    );
  }
  const res = await p.exec();
  const failed = res?.find(([err]) => err);
  if (failed?.[0]) throw failed[0];
  return msgs.length;
}

/** Simple lock with expiry (cron jobs that must run on one instance). */
export async function tryLock(redis: Redis, name: string, ttlMs: number): Promise<boolean> {
  return (await redis.set(KEYS.lock(name), String(process.pid), 'PX', ttlMs, 'NX')) === 'OK';
}
