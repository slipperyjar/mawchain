/**
 * API load (P19 §3): constant-rate REST reads over the public endpoints the apps hit hardest, plus
 * WS clients subscribed to live trades, against a running API. Reports REST latency percentiles
 * and status codes, and two WS latencies per trade frame:
 *   - hub latency  = receive time − frame `ts` (API publish → client, the P06 definition);
 *   - end to end   = receive time − trade `ts` (block time → client: block interval, indexing and
 *                    delivery together).
 *
 *   pnpm --filter @degen/security-load api -- --rps 300 --duration 300 --ws-clients 50
 *
 * The API allows 50 WS connections and `RATE_LIMIT_PER_SECOND` requests per source IP. Against an
 * API that trusts a proxy (`TRUST_PROXY=1`, reached from a private address), `--spread-ips N`
 * sends every request and WS upgrade with an `X-Forwarded-For` from a pool of N private addresses,
 * the way nginx forwards many users, so the per-IP limits stay as in production. Otherwise raise
 * the limits on a test deployment or run several generator hosts. 2,000 WS clients on one hub
 * are also measured by `pnpm --filter @degen/service-api load:ws` (see README).
 *
 * Environment: DEGEN_ENV (local | devnet; testnet refused), LOAD_API (REST base with /v1),
 * LOAD_API_WS.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { parseEnv, type DegenEnv } from '@degen/config';
import { getNetwork } from '@degen/sdk';
import { Counter, due, nth, summarize } from './stats.ts';

const argv = process.argv.slice(2);
const { values: args } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    rps: { type: 'string', default: '300' },
    duration: { type: 'string', default: '300' },
    'ws-clients': { type: 'string', default: '50' },
    tokens: { type: 'string', default: '10' },
    'spread-ips': { type: 'string', default: '0' },
    out: { type: 'string' },
  },
});

const env: DegenEnv = parseEnv(process.env['DEGEN_ENV'] ?? 'local') ?? 'local';
if (env === 'testnet') {
  console.error('refusing to load the public testnet: run on local or devnet');
  process.exit(2);
}
const net = getNetwork(env);
const API = (process.env['LOAD_API'] ?? net.api).replace(/\/+$/, '');
const WS = process.env['LOAD_API_WS'] ?? net.apiWs;
const RPS = Number(args.rps);
const DURATION_S = Number(args.duration);
const WS_CLIENTS = Number(args['ws-clients']);
const TOKENS = Number(args.tokens);
const SPREAD_IPS = Number(args['spread-ips']);
if (!Number.isInteger(SPREAD_IPS) || SPREAD_IPS < 0 || SPREAD_IPS > 65_536) {
  console.error('--spread-ips must be an integer from 0 to 65536');
  process.exit(2);
}
const repo = fileURLToPath(new URL('../../..', import.meta.url));

/** Proxy headers for request `i`: an address from the 10.77.0.0/16 pool, or none. */
function forwardedFor(i: number): Record<string, string> {
  if (SPREAD_IPS === 0) return {};
  const n = i % SPREAD_IPS;
  return { 'x-forwarded-for': `10.77.${n >> 8}.${n & 255}` };
}

/** Node's WebSocket (undici) also accepts `{ headers }`; the DOM typings only know protocols. */
const NodeWebSocket = WebSocket as unknown as new (
  url: string,
  init: { headers: Record<string, string> },
) => WebSocket;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: forwardedFor(0) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** The read mix of the apps: lists, token pages, trades, candles, holders, search, status. */
function restPaths(tas: string[]): Array<{ route: string; path: () => string }> {
  const ta = () => nth(tas, Math.floor(Math.random() * tas.length));
  return [
    { route: 'tokens trending', path: () => '/tokens?sort=trending&limit=50' },
    { route: 'tokens new', path: () => '/tokens?sort=new&limit=50' },
    { route: 'pulse', path: () => '/pulse?col=new' },
    { route: 'token', path: () => `/tokens/${ta()}` },
    { route: 'token', path: () => `/tokens/${ta()}` },
    { route: 'trades', path: () => `/tokens/${ta()}/trades?limit=50` },
    { route: 'candles', path: () => `/tokens/${ta()}/candles?tf=1m` },
    { route: 'holders', path: () => `/tokens/${ta()}/holders?limit=20` },
    { route: 'search', path: () => `/search?q=${encodeURIComponent('lo')}` },
    { route: 'status', path: () => '/status' },
    { route: 'pools', path: () => '/pools?limit=50' },
  ];
}

interface TradeFrame {
  ch?: string;
  ts?: number;
  data?: unknown;
}

async function main() {
  const list = await getJson<{ items: Array<{ ta: string }> }>(
    `/tokens?sort=trending&limit=${TOKENS}`,
  );
  const tas = list.items.map((t) => t.ta);
  if (tas.length === 0) throw new Error('the API lists no tokens: run the chain load first');
  const paths = restPaths(tas);

  // WS clients: each subscribes to every token's trades.
  const hub: number[] = [];
  const e2e: number[] = [];
  const wsErrors = new Counter();
  let wsOpen = 0;
  const sockets: WebSocket[] = [];
  for (let i = 0; i < WS_CLIENTS; i++) {
    const ws = new NodeWebSocket(WS, { headers: forwardedFor(i) });
    sockets.push(ws);
    ws.onopen = () => {
      wsOpen++;
      for (const ta of tas) ws.send(JSON.stringify({ op: 'sub', ch: `trades:${ta}` }));
    };
    ws.onerror = () => wsErrors.add('error');
    ws.onclose = (ev) => {
      if (ev.code !== 1000) wsErrors.add(`close ${ev.code}`);
    };
    ws.onmessage = (ev) => {
      const now = Date.now();
      const m = JSON.parse(String(ev.data)) as TradeFrame;
      if (!m.ch?.startsWith('trades:') || typeof m.ts !== 'number') return;
      hub.push(now - m.ts);
      const items = Array.isArray(m.data) ? m.data : [m.data];
      for (const t of items as Array<{ ts?: number }>)
        if (typeof t?.ts === 'number') e2e.push(now - t.ts);
    };
    if (i % 25 === 24) await new Promise((r) => setTimeout(r, 50));
  }

  const latency: number[] = [];
  const byRoute = new Map<string, number[]>();
  const status = new Counter();
  // Lag of this generator's own event loop: when it is high, the latencies above include it.
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  let started = 0;
  const t0 = Date.now();
  const end = t0 + DURATION_S * 1000;
  const inflight = new Set<Promise<void>>();
  while (Date.now() < end) {
    let n = due(RPS, Date.now() - t0, started);
    while (n-- > 0) {
      started++;
      const { route, path } = nth(paths, started % paths.length);
      const t = Date.now();
      const p = fetch(`${API}${path()}`, { headers: forwardedFor(started) })
        .then(async (res) => {
          await res.arrayBuffer();
          status.add(String(res.status));
          if (!res.ok) return;
          const ms = Date.now() - t;
          latency.push(ms);
          const list = byRoute.get(route) ?? [];
          list.push(ms);
          byRoute.set(route, list);
        })
        .catch((e: unknown) => status.add(`error ${(e as Error).message.slice(0, 40)}`))
        .finally(() => inflight.delete(p));
      inflight.add(p);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  await Promise.all(inflight);
  for (const s of sockets) s.close(1000);
  loop.disable();

  const result = {
    env,
    api: API,
    startedAt: new Date(t0).toISOString(),
    target: {
      rps: RPS,
      durationS: DURATION_S,
      wsClients: WS_CLIENTS,
      tokens: tas.length,
      spreadIps: SPREAD_IPS,
    },
    rest: {
      sent: started,
      achievedRps: Math.round((started / DURATION_S) * 10) / 10,
      status: status.toJSON(),
      latencyMs: summarize(latency),
      byRouteMs: Object.fromEntries([...byRoute].map(([r, v]) => [r, summarize(v)])),
    },
    generator: {
      eventLoopDelayMs: {
        p50: Math.round(loop.percentile(50) / 1e6),
        p99: Math.round(loop.percentile(99) / 1e6),
        max: Math.round(loop.max / 1e6),
      },
    },
    ws: {
      open: wsOpen,
      errors: wsErrors.toJSON(),
      hubLatencyMs: summarize(hub),
      endToEndMs: summarize(e2e),
    },
  };
  const outDir = join(repo, 'security/load/results');
  mkdirSync(outDir, { recursive: true });
  const out = args.out ?? join(outDir, `api-${env}-${RPS}rps-${DURATION_S}s-${t0}.json`);
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  console.log(`saved ${out}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
