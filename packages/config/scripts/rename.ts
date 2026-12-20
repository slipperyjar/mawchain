import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs, stringFlag } from './lib/cli.ts';
import { ConfigError, REPO_ROOT } from './lib/config.ts';
import { readFreezeList, runRename } from './lib/rename.ts';

// Usage:
//   pnpm rename --name "<Brand>" --prefix <hrp> --denom <u…> --display <TICKER> --domain <d> [--short <Short>]
// Any subset of the flags works. Rewrites packages/config/chain.json, runs codegen and then
// `pnpm brand:build` (wordmark, icons, OG — P07) unless --no-brand or a custom --root is given.
const { flags } = parseArgs(process.argv.slice(2));
const root = resolve(stringFlag(flags, 'root') ?? REPO_ROOT);

try {
  const { frozen, codegen, after } = runRename(root, {
    name: stringFlag(flags, 'name'),
    short: stringFlag(flags, 'short'),
    prefix: stringFlag(flags, 'prefix'),
    denom: stringFlag(flags, 'denom'),
    display: stringFlag(flags, 'display'),
    domain: stringFlag(flags, 'domain'),
  });

  console.log(
    `chain.json updated: ${after.brand.name} · ${after.bech32Prefix}1… · ${after.nativeDenom.base}/${after.nativeDenom.display} · ${after.brand.domain}`,
  );
  for (const f of codegen.written) console.log(`  regenerated ${f}`);

  if (root === REPO_ROOT && !flags.has('no-brand')) {
    console.log('\nRebuilding the brand kit: pnpm brand:build');
    const brand = spawnSync('pnpm', ['--filter', '@degen/ui', 'brand:build'], {
      cwd: root,
      stdio: 'inherit',
    });
    if (brand.status !== 0) {
      console.error('brand:build failed: run `pnpm brand:build` by hand before committing.');
      process.exitCode = 1;
    }
  }

  if (frozen.length > 0) {
    console.warn('\n⚠  FREEZE LIST (docs/knowledge/04-roadmap.md §4)');
    console.warn(
      '   These values must not change after the public testnet (M2): addresses, links and balances break.',
    );
    for (const c of frozen) console.warn(`   • ${c.field}: ${c.from} → ${c.to}`);
    const list = readFreezeList(root);
    if (list.length > 0) {
      console.warn('   Full freeze list:');
      for (const item of list) console.warn(`     - ${item}`);
    }
    console.warn(
      '   Chain IDs and coinType are not touched by rename: edit chain.json by hand if they change too.',
    );
    console.warn(
      '   Next: regenerate genesis (pnpm dev:stack:reset), run all tests and e2e, rebuild the wallet extension.',
    );
  }
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
