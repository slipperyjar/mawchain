import { resolve } from 'node:path';
import { parseArgs, stringFlag } from './lib/cli.ts';
import { REPO_ROOT } from './lib/config.ts';
import { checkGoParams, hasGo } from './lib/go-check.ts';

// Usage: tsx packages/config/scripts/check-go-params.ts [--root <dir>]
const { flags } = parseArgs(process.argv.slice(2));
const root = resolve(stringFlag(flags, 'root') ?? REPO_ROOT);

if (!hasGo()) {
  console.error('go is not installed: install Go (see DECISIONS.md) to check chain/app/params');
  process.exit(1);
}
const { ok, output } = checkGoParams(root);
console.log(output.trimEnd());
if (!ok) process.exit(1);
console.log('chain/app/params: gofmt, vet and build OK (no external dependencies)');
