/**
 * Builds `dist/`: ESM JavaScript + source maps + `.d.ts` for every module (tsc with
 * rewriteRelativeImportExtensions; workspace dependencies stay external). Then checks that every
 * entry of `publishConfig.exports` points at files that exist, so a broken export map fails the build.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', join(root, 'tsconfig.build.json')], {
  stdio: 'inherit',
  cwd: root,
});

// tsc keeps `.ts` specifiers in declarations; rewrite them so every resolver finds the .d.ts files.
const SPECIFIER = /((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+)\.ts(['"])/g;
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
let rewritten = 0;
for (const file of walk(dist)) {
  if (!file.endsWith('.d.ts')) continue;
  const src = readFileSync(file, 'utf8');
  const out = src.replace(SPECIFIER, '$1$2.js$3');
  if (out !== src) {
    writeFileSync(file, out);
    rewritten++;
  }
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  publishConfig: { exports: Record<string, { types: string; default: string }> };
};
const missing: string[] = [];
for (const [entry, target] of Object.entries(pkg.publishConfig.exports)) {
  for (const file of [target.types, target.default]) {
    if (!existsSync(join(root, file))) missing.push(`${entry} → ${file}`);
  }
}
if (missing.length > 0) {
  console.error(`publishConfig.exports points at missing files:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `@degen/sdk built: ${Object.keys(pkg.publishConfig.exports).length} entries, ${rewritten} declaration files rewritten`,
);
