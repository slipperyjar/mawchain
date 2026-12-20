import { resolve } from 'node:path';
import { parseArgs, stringFlag } from './lib/cli.ts';
import { ConfigError, REPO_ROOT, configWarnings, loadConfig } from './lib/config.ts';
import { runCodegen } from './lib/codegen.ts';

// Usage: tsx packages/config/scripts/codegen.ts [--root <dir>] [--check]
const { flags } = parseArgs(process.argv.slice(2));
const root = resolve(stringFlag(flags, 'root') ?? REPO_ROOT);
const check = flags.get('check') === true;

try {
  const result = runCodegen(root, { check });
  for (const w of configWarnings(loadConfig(root))) console.warn(`warning: ${w}`);
  if (check) {
    if (result.written.length > 0) {
      console.error(`codegen drift — run \`pnpm codegen\`:\n  ${result.written.join('\n  ')}`);
      process.exit(1);
    }
    console.log(`codegen: ${result.unchanged.length} files up to date`);
  } else {
    for (const f of result.written) console.log(`  wrote ${f}`);
    console.log(`codegen: ${result.written.length} written, ${result.unchanged.length} unchanged`);
  }
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
