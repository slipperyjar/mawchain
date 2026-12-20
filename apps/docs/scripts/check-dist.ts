/**
 * Post-build checks of dist/ (P16 §4 "docs build without broken links, config values substituted"):
 *
 * 1. no `{{placeholder}}` survived anywhere in the HTML;
 * 2. the values of the documented network (DEGEN_ENV) are on the pages that show them;
 * 3. every root-relative link and asset of every page resolves to a file in dist/, including the
 *    pages injected by starlight-openapi and the Typedoc folder (starlight-links-validator only
 *    sees content pages);
 * 4. every page carries the TESTNET strip and the footer disclaimer; Pagefind built its index.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configValues, docsEnv, hasPlaceholder } from '../src/lib/cfg.ts';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const env = docsEnv();
const v = configValues(env);
const errors: string[] = [];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

const typedoc = join(dist, 'reference', 'sdk');
const pages = walk(dist).filter((p) => !p.startsWith(typedoc));
if (pages.length < 30) errors.push(`only ${pages.length} pages in dist/`);

function resolves(href: string): boolean {
  const path = decodeURIComponent(href.split(/[?#]/)[0] ?? '');
  if (path === '' || path === '/') return existsSync(join(dist, 'index.html'));
  const target = join(dist, path);
  if (existsSync(target) && statSync(target).isFile()) return true;
  return existsSync(join(target, 'index.html'));
}

const ATTR = /\s(?:href|src)="(\/[^"]*)"/g;
for (const file of pages) {
  const rel = relative(dist, file);
  const html = readFileSync(file, 'utf8');
  if (hasPlaceholder(html.replace(/<script[\s\S]*?<\/script>/g, ''))) {
    errors.push(`${rel}: unsubstituted {{placeholder}}`);
  }
  if (rel !== '404.html') {
    if (!html.includes('Tokens have no value')) errors.push(`${rel}: TESTNET strip missing`);
    if (!html.includes('Testnet. Not financial advice.'))
      errors.push(`${rel}: footer disclaimer missing`);
  }
  for (const m of html.matchAll(ATTR)) {
    const href = m[1] as string;
    if (href.startsWith('//')) continue;
    if (!resolves(href)) errors.push(`${rel}: broken link ${href}`);
  }
}

// Values of the documented network where the pages promise them.
const expect: Array<[page: string, values: string[]]> = [
  ['start/index.html', [v.chainId, v.prefix, v.denom, v.gasPrice] as string[]],
  [
    'developers/endpoints/index.html',
    [v.rpc, v.rest, v.api, v.apiWs, v.grpc, v.chainInfo] as string[],
  ],
  ['developers/add-network/index.html', [v.chainId, v.rest, v.rpc] as string[]],
  ['validators/run-a-validator/index.html', [v.installSh, v.chainId, v.gasPrice] as string[]],
  ['developers/transactions/index.html', [v.chainId, v.rpc] as string[]],
  ['products/pump/index.html', [`data-env="${env}"`, 'data-key="trade_fee_bps"']],
];
for (const [page, values] of expect) {
  const file = join(dist, page);
  if (!existsSync(file)) {
    errors.push(`${page}: missing`);
    continue;
  }
  const html = readFileSync(file, 'utf8');
  for (const value of values)
    if (!html.includes(value)) errors.push(`${page}: "${value}" not found`);
}

for (const f of [
  'pagefind/pagefind.js',
  'reference/sdk/index.html',
  'developers/api/reference/index.html',
]) {
  if (!existsSync(join(dist, f))) errors.push(`${f}: missing`);
}

if (errors.length) {
  console.error(
    `check-dist: ${errors.length} problem(s)\n${errors.map((e) => `  - ${e}`).join('\n')}`,
  );
  process.exit(1);
}
console.log(`check-dist: ${pages.length} pages OK for ${env} (${v.chainId})`);
