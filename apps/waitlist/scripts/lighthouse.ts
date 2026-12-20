/**
 * Lighthouse gate for the pre-launch site: mobile emulation with default throttling, performance
 * ≥ 90 and accessibility ≥ 95 on every page. Runs against the built `dist/` served by `vite preview`.
 *
 *   pnpm --filter @degen/waitlist build:local && pnpm --filter @degen/waitlist test:lighthouse
 *
 * CHROME_PATH picks the browser (default: the Playwright Chromium of the dev container, else the
 * chrome-launcher lookup). Reports land in `lighthouse/` (git-ignored by `dist`-style rules).
 */
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { preview } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    pages: { type: 'string', default: '/,/waitlist/,/chain/,/ecosystem/,/roadmap/,/privacy/' },
    perf: { type: 'string', default: '90' },
    a11y: { type: 'string', default: '95' },
    port: { type: 'string', default: '4300' },
  },
});

const MIN = { performance: Number(values.perf), accessibility: Number(values.a11y) };
const PLAYWRIGHT_CHROMIUM = '/opt/pw-browsers/chromium';
const chromePath =
  process.env['CHROME_PATH'] ?? (existsSync(PLAYWRIGHT_CHROMIUM) ? PLAYWRIGHT_CHROMIUM : undefined);

if (!existsSync(join(root, 'dist', 'index.html'))) {
  console.error('dist/ is missing: run `pnpm build:local` (or `pnpm build`) first');
  process.exit(2);
}

const server = await preview({
  root,
  configFile: join(root, 'vite.config.ts'),
  preview: { port: Number(values.port), strictPort: true, host: '127.0.0.1' },
  logLevel: 'warn',
});
const base = `http://127.0.0.1:${values.port}`;
const chrome = await chromeLauncher.launch({
  chromePath,
  chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-proxy-server'],
});

const outDir = join(root, 'lighthouse');
mkdirSync(outDir, { recursive: true });
const failures: string[] = [];
try {
  for (const page of values.pages.split(',')) {
    const result = await lighthouse(`${base}${page}`, {
      port: chrome.port,
      output: 'html',
      logLevel: 'error',
      onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
      formFactor: 'mobile',
    });
    if (!result) throw new Error(`no Lighthouse result for ${page}`);
    const cats = result.lhr.categories;
    const score = (k: string) => Math.round((cats[k]?.score ?? 0) * 100);
    const lcp = result.lhr.audits['largest-contentful-paint']?.displayValue ?? '?';
    const tbt = result.lhr.audits['total-blocking-time']?.displayValue ?? '?';
    const cls = result.lhr.audits['cumulative-layout-shift']?.displayValue ?? '?';
    console.log(
      `${page.padEnd(10)} perf ${score('performance')}  a11y ${score('accessibility')}  ` +
        `bp ${score('best-practices')}  seo ${score('seo')}  LCP ${lcp}  TBT ${tbt}  CLS ${cls}`,
    );
    const name = page === '/' ? 'home' : page.replace(/\//g, '');
    writeFileSync(join(outDir, `${name}.html`), result.report as string);
    for (const [k, min] of Object.entries(MIN)) {
      if (score(k) < min) failures.push(`${page}: ${k} ${score(k)} < ${min}`);
    }
    if (score('accessibility') < 100) {
      for (const a of Object.values(result.lhr.audits)) {
        if (a.score === 0 && cats['accessibility']?.auditRefs.some((r) => r.id === a.id))
          console.log(`  a11y: ${a.id} — ${a.title}`);
      }
    }
  }
} finally {
  chrome.kill();
  await server.close();
}

if (failures.length) {
  console.error(`\nLighthouse gate failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `\nLighthouse gate passed (performance ≥ ${MIN.performance}, accessibility ≥ ${MIN.accessibility}).`,
);
