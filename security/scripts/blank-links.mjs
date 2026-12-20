#!/usr/bin/env node
/**
 * Every `target="_blank"` link in app and package sources carries `rel="noopener noreferrer"`
 * (P19 §2, frontends). Prints offenders and exits 1 when there are any.
 *
 *   node security/scripts/blank-links.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../..', import.meta.url));

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'dist' || n.startsWith('.')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|astro|html)$/.test(n)) out.push(p);
  }
  return out;
}

const files = ['apps', 'packages'].flatMap((d) => walk(join(repo, d)));
const bad = [];
let links = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const re = /target=(?:"_blank"|\{'_blank'\}|\{"_blank"\})/g;
  let m;
  while ((m = re.exec(src))) {
    links++;
    const start = src.lastIndexOf('<', m.index);
    const end = src.indexOf('>', m.index);
    const tag = src.slice(start, end + 1);
    const rel = /rel=(?:"([^"]*)"|\{([^}]*)\})/.exec(tag);
    const v = rel ? (rel[1] ?? rel[2]) : '';
    if (!/noopener/.test(v) || !/noreferrer/.test(v)) {
      bad.push(
        `${relative(repo, f)}:${src.slice(0, m.index).split('\n').length} rel=${JSON.stringify(v)}`,
      );
    }
  }
}
console.log(`${links} target=_blank links in ${files.length} files`);
if (bad.length) {
  console.error(bad.join('\n'));
  process.exit(1);
}
console.log('blank links: all carry noopener noreferrer');
