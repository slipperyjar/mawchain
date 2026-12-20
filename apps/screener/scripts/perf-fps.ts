/**
 * FPS probe for the P12 DoD: opens the screener table in Chromium, waits until N rows are loaded,
 * then counts animation frames for a few seconds twice: idle with live updates, and while the
 * table scrolls continuously. Run `perf:seed` in parallel so updates stream during the probe.
 *
 *   pnpm --filter @degen/screener perf:fps -- --rows 500 --seconds 10
 *   pnpm --filter @degen/screener perf:fps -- --rows 500 --mobile --cpu 4   (390×844, 4× CPU slowdown)
 *   add `--view table|cards` to force a list view (default: cards on mobile, table on desktop)
 *
 * Env: SCREENER_URL (default http://localhost:3004/), PW_CHROMIUM_PATH (pre-installed Chromium).
 * Headless Chromium on a dev box is not a phone: the README records both this number and the
 * manual DevTools measurement.
 */
import { chromium } from '@playwright/test';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? def) : def;
};

export interface FrameStats {
  frames: number;
  avgFps: number;
  p95FrameMs: number;
  longFrames: number;
}

/** Frame deltas → summary (long frame: > 33 ms, i.e. two missed vsyncs at 60 Hz). */
export function summarize(deltas: readonly number[], ms: number): FrameStats {
  const sorted = [...deltas].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  return {
    frames: deltas.length,
    avgFps: Math.round((deltas.length / ms) * 1000 * 10) / 10,
    p95FrameMs: Math.round(p95 * 10) / 10,
    longFrames: deltas.filter((d) => d > 33).length,
  };
}

/** Runs in the page: frame deltas for `ms`, optionally scrolling the table's scroll container. */
const PROBE = `((ms, scroll) => new Promise((resolve) => {
  const grid = document.querySelector('[role=grid]');
  let el = grid;
  while (el && el.scrollHeight <= el.clientHeight + 1) el = el.parentElement;
  const scroller = el || document.scrollingElement || document.documentElement;
  const deltas = [];
  let last = performance.now();
  const end = last + ms;
  let dir = 1;
  const step = (t) => {
    deltas.push(t - last);
    last = t;
    if (scroll) {
      scroller.scrollTop += dir * 24;
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) dir = -1;
      else if (scroller.scrollTop <= 0) dir = 1;
    }
    if (t < end) requestAnimationFrame(step);
    else resolve(deltas.slice(1));
  };
  requestAnimationFrame(step);
}))`;

async function main(): Promise<void> {
  const url = process.env.SCREENER_URL ?? 'http://localhost:3004/';
  const rows = Number(arg('rows', '500'));
  const ms = Number(arg('seconds', '10')) * 1000;
  const mobile = process.argv.includes('--mobile');
  const cpu = Number(arg('cpu', '1'));
  const view = arg('view', mobile ? 'cards' : 'table');
  if (view !== 'table' && view !== 'cards') throw new Error('--view must be table or cards');
  const browser = await chromium.launch({
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
  });
  try {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    if (cpu > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    }
    await page.addInitScript(`localStorage.setItem('degen:screener:view', '"${view}"')`);
    await page.goto(url);
    await page.waitForFunction(
      `Number(document.querySelector('[role=grid]')?.getAttribute('aria-rowcount')) >= ${rows + 1}`,
      undefined,
      { timeout: 90_000, polling: 500 },
    );
    // plain JS source: tsx would inject helpers (`__name`) into a function passed to evaluate
    const run = (scroll: boolean) => page.evaluate<number[]>(`${PROBE}(${ms}, ${scroll})`);
    const idle = summarize(await run(false), ms);
    const scrolling = summarize(await run(true), ms);
    const loaded = await page.evaluate<number>(
      `Number(document.querySelector('[role=grid]')?.getAttribute('aria-rowcount'))`,
    );
    console.log(
      JSON.stringify(
        {
          url,
          viewport: mobile ? 'mobile' : 'desktop',
          view,
          cpu,
          rows: loaded - 1,
          idle,
          scrolling,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
