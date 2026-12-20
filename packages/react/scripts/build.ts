/**
 * Builds `dist/`: ESM JavaScript (react-jsx runtime) + source maps + `.d.ts`; @degen/sdk, React and
 * TanStack Query stay external. Fails when publishConfig.exports points at a missing file.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
// `paths: {}` makes @degen/* resolve through node_modules, so tsc reads them as dependencies and
// emits only this package; the imports stay bare specifiers.
execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', join(root, 'tsconfig.build.json')], {
  stdio: 'inherit',
  cwd: root,
});

const SPECIFIER = /((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+)\.tsx?(['"])/g;
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
for (const file of walk(dist)) {
  if (!file.endsWith('.d.ts')) continue;
  const src = readFileSync(file, 'utf8');
  const out = src.replace(SPECIFIER, '$1$2.js$3');
  if (out !== src) writeFileSync(file, out);
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  publishConfig: { exports: Record<string, { types: string; default: string }> };
};
const missing = Object.entries(pkg.publishConfig.exports).flatMap(([entry, t]) =>
  [t.types, t.default].filter((f) => !existsSync(join(root, f))).map((f) => `${entry} → ${f}`),
);
if (missing.length > 0) {
  console.error(`publishConfig.exports points at missing files:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
console.log('@degen/react built');
