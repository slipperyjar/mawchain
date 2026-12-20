import { resolve } from 'node:path';
import { parseArgs, stringFlag } from './lib/cli.ts';
import { REPO_ROOT } from './lib/config.ts';
import { checkVectors } from './lib/vectors.ts';

// Usage: tsx packages/config/scripts/vectors-check.ts [--root <dir>]
const { flags } = parseArgs(process.argv.slice(2));
const root = resolve(stringFlag(flags, 'root') ?? REPO_ROOT);

const { errors, notes } = checkVectors(root);
for (const n of notes) console.log(`  ${n}`);
if (errors.length > 0) {
  console.error(`vectors:check failed:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}
console.log('vectors:check OK');
