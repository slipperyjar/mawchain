/**
 * WS hub load test (P06 acceptance: 1000 clients × 5 subscriptions, 50 trades per second,
 * p95 delivery ≤ 1 s). Runs the real hub (src/ws.ts) on an ephemeral port with a real Redis and
 * the indexer's Lua publisher; the clients run in a forked process so they do not share the hub's
 * event loop. Every trade publishes 3 frames (trades:, token:, candles:<ta>:1m); delivery latency
 * is `receive time − frame ts` (both processes read the same clock).
 *
 *   REDIS_URL=redis://localhost:6379/5 pnpm --filter @degen/service-api load:ws
 *   … load:ws -- --clients 1000 --subs 5 --tps 50 --seconds 30 --tokens 20
 *
 * Use a spare Redis DB: the script only writes seq keys of fake channels (`degen:seq:*`).
 * Exit code 1 when p95 > 1000 ms or a frame is lost.
 */
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Redis } from 'ioredis';
import { WebSocket } from 'ws';
import { toBech32 } from '@degen/sdk/address';
import {
  ch,
  connect,
  createLogger,
  loadApiEnv,
  publishWs,
  type WsPublish,
} from '@degen/service-shared';
import type { WsChannel } from '@degen/types';
import { createApiMetrics } from '../src/metrics.ts';
import { originChecker } from '../src/origin.ts';
import { attachWsHub } from '../src/ws.ts';

// `pnpm run x -- --flag` forwards the `--` itself: drop it so the flags are parsed.
const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    role: { type: 'string', default: 'hub' },
    url: { type: 'string', default: '' },
    clients: { type: 'string', default: '1000' },
    subs: { type: 'string', default: '5' },
    tps: { type: 'string', default: '50' },
    seconds: { type: 'string', default: '30' },
    tokens: { type: 'string', default: '20' },
    channels: { type: 'string', default: '' },
  },
});

function posInt(name: string, v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer`);
  return n;
}

type ToChild = { op: 'stats'; published: Record<string, number> };
type ToParent =
  | { op: 'ready'; connected: number; failed: number; connectMs: number }
  | { op: 'stats'; received: number; expected: number; latencies: number[] };

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

async function clientsRole(): Promise<void> {
  const url = values.url;
  const nClients = posInt('clients', values.clients);
  const nSubs = posInt('subs', values.subs);
  const all = values.channels.split(',').filter(Boolean);
  if (nSubs > all.length) throw new Error('--subs exceeds the number of published channels');
  const subsOf: string[][] = [];
  const received = new Map<string, number>();
  const latencies: number[] = [];
  let failed = 0;
  const t0 = Date.now();
  const sockets: WebSocket[] = [];

  const openOne = (i: number) =>
    new Promise<void>((resolve) => {
      const ws = new WebSocket(url);
      const picks = new Set<string>();
      while (picks.size < nSubs)
        picks.add(
          all[(i * 7 + picks.size * 13 + Math.floor(Math.random() * all.length)) % all.length] ??
            '',
        );
      subsOf[i] = [...picks];
      ws.on('open', () => {
        for (const c of picks) ws.send(JSON.stringify({ op: 'sub', ch: c }));
        sockets.push(ws);
        resolve();
      });
      ws.on('message', (raw) => {
        const now = Date.now();
        const m = JSON.parse(raw.toString()) as { ch?: string; ts?: number; op?: string };
        if (typeof m.ch !== 'string' || typeof m.ts !== 'number') return;
        latencies.push(now - m.ts);
        received.set(m.ch, (received.get(m.ch) ?? 0) + 1);
      });
      ws.on('error', () => {
        failed++;
        resolve();
      });
    });

  // batches of 50 connections, like a real crowd arriving over a few seconds
  for (let i = 0; i < nClients; i += 50) {
    await Promise.all(Array.from({ length: Math.min(50, nClients - i) }, (_, k) => openOne(i + k)));
  }
  // subscriptions are processed asynchronously by the hub: give them a moment
  await new Promise((r) => setTimeout(r, 1000));
  process.send?.({
    op: 'ready',
    connected: sockets.length,
    failed,
    connectMs: Date.now() - t0,
  } satisfies ToParent);

  process.on('message', (msg: ToChild) => {
    if (msg.op !== 'stats') return;
    let expected = 0;
    for (const subs of subsOf) for (const c of subs ?? []) expected += msg.published[c] ?? 0;
    let total = 0;
    for (const n of received.values()) total += n;
    process.send?.({ op: 'stats', received: total, expected, latencies } satisfies ToParent);
    for (const ws of sockets) ws.terminate();
    setTimeout(() => process.exit(0), 100);
  });
}

async function hubRole(): Promise<void> {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl)
    throw new Error('REDIS_URL is required (use a spare DB, e.g. redis://localhost:6379/5)');
  const nClients = posInt('clients', values.clients);
  const nSubs = posInt('subs', values.subs);
  const tps = posInt('tps', values.tps);
  const seconds = posInt('seconds', values.seconds);
  const nTokens = posInt('tokens', values.tokens);

  const env = loadApiEnv({
    ...process.env,
    DATABASE_URL: 'postgres://load@127.0.0.1:1/load',
    REDIS_URL: redisUrl,
  });
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  const deps = {
    sql: connect(env.databaseUrl, { max: 1 }), // never queried: no tx: channels here
    redis,
    env,
    log: createLogger('load-ws', 'warn'),
    metrics: createApiMetrics(),
    media: null,
    isAllowedOrigin: originChecker(env),
    fetch: globalThis.fetch,
  };
  const server = createServer((_req, res) => res.writeHead(404).end());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const hub = attachWsHub(server, deps, { maxConnectionsPerIp: nClients + 10 });
  const port = (server.address() as { port: number }).port;

  const tas = Array.from({ length: nTokens }, () => toBech32(randomBytes(32)));
  const frameSets: WsChannel[][] = tas.map((ta) => [
    ch.trades(ta),
    ch.token(ta),
    ch.candles(ta, '1m'),
  ]);
  const allChannels = frameSets.flat();

  const child = fork(fileURLToPath(import.meta.url), [
    '--role',
    'clients',
    '--url',
    `ws://127.0.0.1:${port}/v1/ws`,
    '--clients',
    String(nClients),
    '--subs',
    String(nSubs),
    '--channels',
    allChannels.join(','),
  ]);
  const fromChild = <T extends ToParent['op']>(op: T) =>
    new Promise<Extract<ToParent, { op: T }>>((resolve) => {
      const on = (m: ToParent) => {
        if (m.op !== op) return;
        child.off('message', on);
        resolve(m as Extract<ToParent, { op: T }>);
      };
      child.on('message', on);
    });

  const ready = await fromChild('ready');
  console.log(
    `connected ${ready.connected}/${nClients} clients in ${ready.connectMs} ms (${ready.failed} failed), ` +
      `hub: ${hub.clients} clients, ${hub.channels} channels`,
  );

  const published: Record<string, number> = {};
  const interval = Math.max(1, Math.round(1000 / tps));
  const total = tps * seconds;
  let sent = 0;
  const started = Date.now();
  await new Promise<void>((resolve, reject) => {
    const timer = setInterval(() => {
      const due = Math.min(total, Math.floor(((Date.now() - started) / 1000) * tps) + 1);
      const batch: WsPublish[] = [];
      while (sent < due) {
        const i = sent % tas.length;
        const data = {
          trade: sent,
          ta: tas[i],
          side: sent % 2 ? 'buy' : 'sell',
          amountIn: String(1_000_000 + sent),
        };
        for (const c of frameSets[i] ?? []) {
          batch.push({ ch: c, data });
          published[c] = (published[c] ?? 0) + 1;
        }
        sent++;
      }
      if (batch.length) publishWs(redis, batch).catch(reject);
      if (sent >= total) {
        clearInterval(timer);
        resolve();
      }
    }, interval);
  });
  console.log(`published ${sent} trades (${sent * 3} frames) in ${Date.now() - started} ms`);
  await new Promise((r) => setTimeout(r, 2000));

  child.send({ op: 'stats', published } satisfies ToChild);
  const stats = await fromChild('stats');
  const sorted = stats.latencies.sort((a, b) => a - b);
  const p95 = percentile(sorted, 95);
  const lost = stats.expected - stats.received;
  console.log(
    [
      `deliveries ${stats.received}/${stats.expected}${lost ? ` (LOST ${lost})` : ''}`,
      `latency ms: p50 ${percentile(sorted, 50)}, p95 ${p95}, p99 ${percentile(sorted, 99)}, max ${sorted.at(-1) ?? 0}`,
      `target: p95 ≤ 1000 ms → ${p95 <= 1000 && lost === 0 ? 'PASS' : 'FAIL'}`,
    ].join('\n'),
  );

  await hub.close();
  server.close();
  await deps.sql.end({ timeout: 0 });
  redis.disconnect();
  process.exit(p95 <= 1000 && lost === 0 ? 0 : 1);
}

if (values.role === 'clients') await clientsRole();
else await hubRole();
