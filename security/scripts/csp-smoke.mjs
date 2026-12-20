#!/usr/bin/env node
/**
 * CSP smoke test of the built apps (P19, finding 001).
 *
 * Serves each app's dist/ with the headers from its generated dist/_headers (Netlify rule
 * matching: exact paths and `/prefix/*`), opens the given routes in Chromium and fails on any
 * Content-Security-Policy violation, when the page renders nothing or misses the TESTNET strip or
 * the footer disclaimer (P19 §4), and when an app page loads inside a cross-origin frame (only
 * the screener embed may). Network calls to the chain
 * and API fail here (no stack), which is fine: only policy violations count.
 *
 *   pnpm build                       # or build the apps you want to check
 *   node security/scripts/csp-smoke.mjs [app ...]
 *
 * `upgrade-insecure-requests` is dropped while serving over plain http on 127.0.0.1; every other
 * directive is enforced exactly as generated.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const repo = fileURLToPath(new URL('../..', import.meta.url));

const SAMPLE_TA = 'maw1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq4mh490';

/** Routes to open per app (the SPA fallback serves index.html; the screener embed has its own entry). */
const ROUTES = {
  hub: ['/', '/status/', '/brand/'],
  swap: ['/'],
  pump: ['/'],
  // A syntactically valid token address (no such token on any network): the embed renders in full.
  screener: ['/', '/new', `/embed/${SAMPLE_TA}?tf=15m`],
  trade: ['/'],
  bridge: ['/'],
  nft: ['/'],
  scan: ['/'],
  faucet: ['/'],
  quests: ['/'],
  names: ['/'],
  docs: ['/', '/start/', '/developers/api/'],
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
  '.pf_meta': 'application/octet-stream',
};

function parseHeaders(text) {
  const rules = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue;
    if (!line.startsWith(' ')) rules.push({ path: line.trim(), headers: [] });
    else {
      const i = line.indexOf(':');
      rules.at(-1).headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  return rules;
}

function matches(pattern, path) {
  if (pattern.endsWith('/*'))
    return path.startsWith(pattern.slice(0, -1)) || path === pattern.slice(0, -2);
  return pattern === path;
}

function serve(dist, rules) {
  return createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = decodeURIComponent(url.pathname);
    let file = normalize(join(dist, path));
    if (!file.startsWith(dist)) {
      res.writeHead(403).end();
      return;
    }
    // Faucet and quests reach their functions or proxy under /api/; there is no backend here.
    if (path.startsWith('/api/')) {
      res
        .writeHead(404, { 'Content-Type': 'application/json' })
        .end('{"error":{"code":"NOT_FOUND"}}');
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      if (extname(path) && !path.endsWith('.html')) {
        res.writeHead(404).end();
        return;
      }
      const embed = path.startsWith('/embed/') && existsSync(join(dist, 'embed.html'));
      file = join(dist, embed ? 'embed.html' : 'index.html');
    }
    const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' };
    for (const r of rules) {
      if (!matches(r.path, path)) continue;
      for (const [k, v] of r.headers) {
        const value =
          k === 'Content-Security-Policy' ? v.replace(/;\s*upgrade-insecure-requests/, '') : v;
        headers[k] = headers[k] ? `${headers[k]}, ${value}` : value;
      }
    }
    res.writeHead(200, headers).end(readFileSync(file));
  });
}

async function check(browser, app) {
  const dir = app === 'wallet' ? 'wallet-web' : app;
  const dist = join(repo, 'apps', dir, 'dist');
  const headersFile = join(dist, '_headers');
  if (!existsSync(headersFile)) return [`${app}: no dist/_headers (build the app first)`];
  const server = serve(dist, parseHeaders(readFileSync(headersFile, 'utf8')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const problems = [];
  try {
    for (const route of ROUTES[app] ?? ['/']) {
      const page = await browser.newPage();
      const violations = [];
      page.on('console', (m) => {
        if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
      });
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (e) => {
          console.error(
            `Refused to load: CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'}`,
          );
        });
      });
      const resp = await page.goto(base + route, { waitUntil: 'load', timeout: 30_000 });
      if (!resp?.headers()['content-security-policy'])
        problems.push(`${app} ${route}: no CSP header`);
      // Some apps play a short boot sequence first: wait for the disclaimer, at most 10 s.
      await page
        .waitForFunction(() => /no value/i.test(document.body?.innerText ?? ''), null, {
          timeout: 10_000,
        })
        .catch(() => undefined);
      await page.waitForTimeout(1_000);
      const text = (await page.evaluate(() => document.body?.innerText ?? '')).trim();
      if (text.length < 20) problems.push(`${app} ${route}: page rendered no text`);
      // Honesty rules (00 §9): the TESTNET strip and the footer disclaimer on every app page.
      const embed = route.startsWith('/embed/');
      if (!embed && !/Tokens have no value/i.test(text))
        problems.push(`${app} ${route}: no TESTNET strip ("Tokens have no value")`);
      if (!embed && !/Not financial advice/i.test(text))
        problems.push(`${app} ${route}: no footer disclaimer ("Not financial advice")`);
      if (embed && !/testnet/i.test(text))
        problems.push(`${app} ${route}: embed without the testnet line`);
      for (const v of new Set(violations)) problems.push(`${app} ${route}: ${v.slice(0, 300)}`);
      console.log(`${problems.length ? '…' : 'ok'} ${app} ${route} (${text.length} chars of text)`);
      await page.close();
    }
  } finally {
    server.close();
  }
  return problems;
}

/**
 * Clickjacking check: a page on another origin frames an app route and, for the screener, the
 * embed. App routes must not load in the frame; the embed must.
 */
async function framing(browser, app, route, expectFramed) {
  const dist = join(repo, 'apps', app, 'dist');
  if (!existsSync(join(dist, '_headers'))) return [];
  const server = serve(dist, parseHeaders(readFileSync(join(dist, '_headers'), 'utf8')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const target = `http://127.0.0.1:${server.address().port}${route}`;
  const parent = createServer((_req, res) =>
    res
      .writeHead(200, { 'Content-Type': 'text/html' })
      .end(
        `<!doctype html><title>parent</title><iframe src="${target}" width="800" height="600"></iframe>`,
      ),
  );
  await new Promise((r) => parent.listen(0, 'localhost', r));
  const problems = [];
  try {
    const page = await browser.newPage();
    await page.goto(`http://localhost:${parent.address().port}/`, { waitUntil: 'load' });
    await page.waitForTimeout(2_500);
    const frame = page.frames().find((f) => f !== page.mainFrame());
    let text = '';
    try {
      text =
        frame && !frame.url().startsWith('chrome-error')
          ? await frame.evaluate(() => document.body?.innerText ?? '')
          : '';
    } catch {
      text = '';
    }
    // The screener app also refuses to run in a frame on its own (src/lib/frame.ts).
    const framed = text.trim().length > 0 && !text.includes('Open the screener in its own tab');
    if (framed !== expectFramed)
      problems.push(
        `${app} ${route}: ${framed ? 'rendered inside a cross-origin frame' : 'did not render in a frame'}`,
      );
    console.log(
      `${framed === expectFramed ? 'ok' : '…'} frame ${app} ${route}: ${framed ? 'framed' : 'refused'}`,
    );
    await page.close();
  } finally {
    server.close();
    parent.close();
  }
  return problems;
}

const apps = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(ROUTES);
const browser = await chromium.launch();
const problems = [];
try {
  for (const app of apps) problems.push(...(await check(browser, app)));
  for (const app of apps) {
    for (const route of (ROUTES[app] ?? ['/']).filter((r) => !r.startsWith('/embed/')))
      problems.push(...(await framing(browser, app, route, false)));
  }
  if (apps.includes('screener')) {
    problems.push(...(await framing(browser, 'screener', `/embed/${SAMPLE_TA}`, true)));
    // A path no header rule lists: the in-app frame guard must still refuse.
    problems.push(...(await framing(browser, 'screener', '/not-a-listed-route', false)));
  }
} finally {
  await browser.close();
}
if (problems.length) {
  console.error(`\nCSP smoke: ${problems.length} problem(s)\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`\nCSP smoke: ${apps.length} app(s), no violations`);
