/**
 * Pulse load test (P13 §7): 200+ cards in the three columns while about 20 trades a second stream
 * in, measured at the browser's frame rate.
 *
 * The data comes from the SDK mock indexer (`@degen/sdk/mock-server`, MOCK) started in this
 * process: one block a second, 100 fresh tokens in New Pairs, 50 tokens pushed into Final Stretch,
 * the mock's migrated tokens, a new token every second, and 20 trades a second on the cards (each
 * one a `pulse:{col}` upsert with new txns, like the indexer sends after a trade). The page talks to
 * the usual local API URL; Playwright routes its HTTP requests and its WebSocket to the mock, so the
 * real local stack can keep running.
 *
 * Measures a production build for the local network (`vite build --mode development` + `vite preview` on
 * port 4173) unless PERF_URL points at a running terminal.
 *
 *   pnpm --filter @degen/trade perf:pulse            # 15 s measurement
 *   PERF_SECONDS=30 pnpm --filter @degen/trade perf:pulse
 *   PERF_TPS=50 pnpm --filter @degen/trade perf:pulse  # the P19 §3 rate (default 20, P13 §7)
 *
 * Writes test-results/perf-pulse.json and exits 1 when fewer than 200 cards load or the average
 * frame rate is under 55 fps. PW_CHROMIUM_PATH points at a pre-installed Chromium.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { ENDPOINTS } from '@degen/config';
import { DegenApi } from '@degen/sdk';
import { startMockServer } from '@degen/sdk/mock-server';
import type { PulseColumn, TokenWithStats } from '@degen/types';
import { chromium } from '@playwright/test';

const SECONDS = Number(process.env.PERF_SECONDS ?? 15);
const MIN_FPS = 55;
const TRADES_PER_SECOND = Number(process.env.PERF_TPS ?? 20);
if (!Number.isInteger(TRADES_PER_SECOND) || TRADES_PER_SECOND < 1 || TRADES_PER_SECOND > 1000) {
  throw new Error(`PERF_TPS must be an integer in 1..1000, got ${process.env.PERF_TPS}`);
}
const PREVIEW_PORT = 4173;
/** production build with the local endpoints (`--mode development` resolves to the local network; Vite reserves the name "local"), kept out of dist/ */
const OUT_DIR = 'node_modules/.perf-dist';
const API = `${ENDPOINTS.local.api}/v1`;

/**
 * Frame deltas over `ms` (requestAnimationFrame) and long tasks, run in the page. A string, not a
 * function: the TS loader would decorate a function with helpers the page does not have.
 */
const MEASURE = `async (ms) => {
  const deltas = [];
  let longTasks = 0;
  let longTaskMs = 0;
  const po = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) { longTasks++; longTaskMs += e.duration; }
  });
  try { po.observe({ type: 'longtask', buffered: false }); } catch {}
  await new Promise((resolve) => {
    let last = performance.now();
    const start = last;
    const step = (t) => {
      deltas.push(t - last);
      last = t;
      if (t - start < ms) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
  po.disconnect();
  return { deltas, longTasks, longTaskMs };
}`;

function reachable(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = get(url, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
  });
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit' });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')}: ${code}`)),
    );
  });
}

/** A production build served by `vite preview`, or the terminal at PERF_URL. */
async function ensureApp(): Promise<{ url: string; server: ChildProcess | null }> {
  if (process.env.PERF_URL) return { url: process.env.PERF_URL, server: null };
  const url = `http://127.0.0.1:${PREVIEW_PORT}`;
  await run('pnpm', [
    'exec',
    'vite',
    'build',
    '--mode',
    'development',
    '--outDir',
    OUT_DIR,
    '--emptyOutDir',
    '--logLevel',
    'error',
  ]);
  const server = spawn(
    'pnpm',
    [
      'exec',
      'vite',
      'preview',
      '--outDir',
      OUT_DIR,
      '--host',
      '127.0.0.1',
      '--port',
      String(PREVIEW_PORT),
      '--strictPort',
    ],
    { stdio: 'ignore' },
  );
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    if (await reachable(url)) return { url, server };
    await new Promise((r) => setTimeout(r, 500));
  }
  server.kill();
  throw new Error(`vite preview did not start on ${url}`);
}

type Upsert = { op: 'upsert'; item: TokenWithStats };

/** A trade as Pulse sees it: the card's stats with one more buy or sell. */
function traded(t: TokenWithStats, buy: boolean, now: number): TokenWithStats {
  const h24 = t.stats.txns.h24;
  return {
    ...t,
    stats: {
      ...t.stats,
      txns: {
        ...t.stats.txns,
        h24: { buys: h24.buys + (buy ? 1 : 0), sells: h24.sells + (buy ? 0 : 1) },
      },
      updatedAt: now,
    },
  };
}

async function main() {
  const app = await ensureApp();
  const mock = await startMockServer({ tokens: 300, tickMs: 1_000, seed: 13 });
  for (let i = 0; i < 100; i++) mock.launch();
  const launches = setInterval(() => mock.launch(), 1_000);
  // the cards the trade stream hits: every column's snapshot plus the stretch push below
  const onCards = new Map<string, { col: PulseColumn; t: TokenWithStats }>();
  const mockApi = new DegenApi({ baseUrl: mock.url });
  for (const col of ['new', 'migrated'] as const) {
    for (const t of await mockApi.pulse(col)) if (t.ta) onCards.set(`${col}:${t.ta}`, { col, t });
  }
  let trades = 0;
  let tradeTimer: ReturnType<typeof setInterval> | null = null;
  const browser = await chromium.launch({
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
  });
  let wsMessages = 0;
  let tradeMessages = 0;
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // REST → the mock (same paths under /v1)
    await context.route(`${API}/**`, async (route) => {
      const url = route.request().url().replace(API, mock.url);
      const response = await route.fetch({ url });
      await route.fulfill({ response });
    });
    // mock token images live on a placeholder host: no network for them
    await context.route(/^https:\/\/media\./, (route) => route.abort());
    // WS → the mock, frame by frame
    await context.routeWebSocket(/\/v1\/ws/, (ws) => {
      const up = new WebSocket(mock.wsUrl);
      const queue: string[] = [];
      up.addEventListener('open', () => {
        for (const m of queue.splice(0)) up.send(m);
      });
      up.addEventListener('message', (e) => {
        const text = String(e.data);
        wsMessages++;
        if (text.includes('"ch":"pulse:')) tradeMessages++;
        ws.send(text);
      });
      up.addEventListener('close', () => ws.close());
      ws.onMessage((m) => {
        const text = typeof m === 'string' ? m : m.toString('utf8');
        if (up.readyState === WebSocket.OPEN) up.send(text);
        else queue.push(text);
      });
      ws.onClose(() => up.close());
    });

    const page = await context.newPage();
    await page.goto(`${app.url}/pulse`);
    await page.getByTestId('pulse-col-new').waitFor();
    await page.waitForTimeout(1_500);
    // 50 tokens close to graduation stream into Final Stretch
    const stretch = [...onCards.values()].filter((c) => c.col === 'new').slice(0, 50);
    stretch.forEach(({ t }, i) => {
      const curve = t.stats.curve ? { ...t.stats.curve, progressBps: 6000 + i * 70 } : null;
      const item = { ...t, stats: { ...t.stats, curve } };
      onCards.set(`stretch:${t.ta}`, { col: 'stretch', t: item });
      mock.publish('pulse:stretch', { op: 'upsert', item } satisfies Upsert);
    });
    // TRADES_PER_SECOND trades a second on the cards
    const keys = [...onCards.keys()];
    let seed = 7;
    tradeTimer = setInterval(() => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const key = keys[seed % keys.length] as string;
      const c = onCards.get(key);
      if (!c) return;
      const next = traded(c.t, seed % 3 !== 0, Date.now());
      onCards.set(key, { col: c.col, t: next });
      mock.publish(`pulse:${c.col}`, { op: 'upsert', item: next } satisfies Upsert);
      trades++;
    }, 1_000 / TRADES_PER_SECOND);
    // let the snapshot load and the stream settle
    await page.waitForTimeout(2_500);
    const cards = await Promise.all(
      ['new', 'stretch', 'migrated'].map(async (c) => ({
        col: c,
        count: Number((await page.getByTestId(`pulse-col-${c}`).getAttribute('data-count')) ?? '0'),
      })),
    );
    const before = { ws: wsMessages, trades: tradeMessages, sent: trades };
    const frames = (await page.evaluate(`(${MEASURE})(${SECONDS * 1000})`)) as {
      deltas: number[];
      longTasks: number;
      longTaskMs: number;
    };
    const streamed = {
      ws: wsMessages - before.ws,
      trades: tradeMessages - before.trades,
      sent: trades - before.sent,
    };

    const sorted = [...frames.deltas].sort((a, b) => a - b);
    const total = frames.deltas.reduce((a, b) => a + b, 0);
    const pct = (q: number) =>
      sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
    const janky = frames.deltas.filter((d) => d > 25).length;
    const report = {
      at: new Date().toISOString(),
      data: 'MOCK indexer (@degen/sdk/mock-server)',
      seconds: SECONDS,
      cards,
      totalCards: cards.reduce((a, c) => a + c.count, 0),
      streamedPerSecond: {
        tradesOnCards: Math.round((streamed.sent / SECONDS) * 10) / 10,
        wsMessages: Math.round(streamed.ws / SECONDS),
        pulseMessages: Math.round(streamed.trades / SECONDS),
      },
      build: process.env.PERF_URL
        ? 'as served at PERF_URL'
        : 'production (vite build --mode development + preview)',
      fps: Math.round((frames.deltas.length / total) * 1000 * 10) / 10,
      frameMs: {
        p50: Math.round(pct(0.5) * 10) / 10,
        p95: Math.round(pct(0.95) * 10) / 10,
        p99: Math.round(pct(0.99) * 10) / 10,
      },
      jankyFramePct: Math.round((janky / frames.deltas.length) * 1000) / 10,
      longTasks: frames.longTasks,
      longTaskMs: Math.round(frames.longTaskMs),
    };
    mkdirSync('test-results', { recursive: true });
    writeFileSync('test-results/perf-pulse.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (report.totalCards < 200) {
      console.error(`only ${report.totalCards} cards loaded`);
      process.exitCode = 1;
    }
    if (report.fps < MIN_FPS) {
      console.error(`average ${report.fps} fps is under ${MIN_FPS}`);
      process.exitCode = 1;
    }
  } finally {
    clearInterval(launches);
    if (tradeTimer) clearInterval(tradeTimer);
    await browser.close();
    await mock.close();
    app.server?.kill();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
