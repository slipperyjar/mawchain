/**
 * Post-build step: writes dist/_headers with the docs Content-Security-Policy (P19 finding 001).
 *
 * Starlight, Pagefind and the Typedoc pages ship small inline scripts (theme, search, navigation):
 * each one is allowed by its sha256 hash, so no `'unsafe-inline'` is needed. Pagefind compiles
 * WebAssembly, hence `'wasm-unsafe-eval'`. An inline event handler or a `javascript:` URL would be
 * blocked by the policy, so it fails the build here instead of breaking a page in production.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  blockedInlineCode,
  inlineScriptHashes,
  renderNetlifyHeaders,
  securityHeaderRules,
} from '@degen/config/headers';
import { docsEnv } from '../src/lib/cfg.ts';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

const hashes = new Set<string>();
const errors: string[] = [];
for (const file of walk(dist)) {
  const html = readFileSync(file, 'utf8');
  const blocked = blockedInlineCode(html);
  if (blocked.length) errors.push(`${relative(dist, file)}: ${[...new Set(blocked)].join(', ')}`);
  for (const h of inlineScriptHashes(html)) hashes.add(h);
}
if (errors.length) {
  console.error(`inline code the CSP would block:\n${errors.slice(0, 20).join('\n')}`);
  process.exit(1);
}

const rules = securityHeaderRules('docs', docsEnv(), {
  scriptHashes: [...hashes].sort(),
  wasm: true,
});
writeFileSync(join(dist, '_headers'), renderNetlifyHeaders(rules, 'scripts/headers.ts'));
console.log(`_headers: CSP with ${hashes.size} inline script hashes`);
