/**
 * P14 bridge E2E stand.
 *
 *   tsx stand.ts up     write .stand/, start the nodes, deploy and initialize the bridges, fund the
 *                       keys, start the 3 attesters, wait until they serve metrics
 *   tsx stand.ts down   stop everything and delete the stand state
 *   tsx stand.ts env    write .stand/ only (genesis params + attester env files)
 *
 * STAND_RUNTIME=compose (default) runs docker-compose.yml; STAND_RUNTIME=process runs local
 * processes (needs `make -C chain build`, `anvil`, `solana-test-validator` or Docker for the Anchor
 * image, and STAND_DATABASE_URL). The Solana program must be built first (`anchor build`).
 * STAND_BUILD=false skips rebuilding the attester image in the compose runtime.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { ATTESTERS } from './lib/keys.ts';
import { standParams } from './lib/params.ts';
import { COMPOSE_FILE, compose, killAll, launch, startAttester } from './lib/procs.ts';
import { setupDegen, setupEvm, setupSolana, solanaChain } from './lib/setup.ts';
import {
  REPO_ROOT,
  STATE_DIR,
  attesterEnv,
  hostEndpoints,
  runtime,
  type Runtime,
} from './lib/stand-env.ts';
import { waitFor } from './lib/wait.ts';

const PROGRAM_SO = join(REPO_ROOT, 'contracts/solana-bridge/target/deploy/degen_bridge.so');

const log = (msg: string) => console.log(`[stand] ${msg}`);

function writeState(rt: Runtime): void {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(
    join(STATE_DIR, 'bridge-params.json'),
    `${JSON.stringify(standParams(), null, 2)}\n`,
  );
  for (const a of ATTESTERS) {
    const env = attesterEnv(a, rt);
    const body = Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    writeFileSync(
      join(STATE_DIR, `attester-${a.index}.env`),
      `# TEST ONLY keys (infra/bridge-stand)\n${body}\n`,
      {
        mode: 0o600,
      },
    );
  }
  log(`wrote ${STATE_DIR}`);
}

// ------------------------------------------------------------------------------------------------ process runtime

function hasBinary(name: string): boolean {
  return spawnSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' }).status === 0;
}

function startNodesProcess(): void {
  const degend = join(REPO_ROOT, 'chain/build/degend');
  if (!existsSync(degend))
    throw new Error('chain/build/degend is missing: run `make -C chain build`');
  launch('anvil', 'anvil', [
    '--port',
    '8545',
    '--chain-id',
    '31337',
    '--block-time',
    '1',
    '--silent',
  ]);
  const program = solanaChain().bridgeAddress as string;
  if (hasBinary('solana-test-validator')) {
    launch('solana', 'solana-test-validator', [
      '--reset',
      '--quiet',
      '--ledger',
      join(STATE_DIR, 'solana-ledger'),
      '--bpf-program',
      program,
      PROGRAM_SO,
    ]);
  } else {
    launch('solana', 'docker', [
      'run',
      '--rm',
      '--name',
      'degen-bridge-stand-solana',
      '--network',
      'host',
      '-v',
      `${join(REPO_ROOT, 'contracts/solana-bridge/target/deploy')}:/program:ro`,
      process.env.STAND_SOLANA_IMAGE ?? 'solanafoundation/anchor:v0.32.1',
      'solana-test-validator',
      '--reset',
      '--quiet',
      '--ledger',
      '/tmp/ledger',
      '--bpf-program',
      program,
      '/program/degen_bridge.so',
    ]);
  }
  launch('degend', join(REPO_ROOT, 'chain/scripts/localnet.sh'), ['ensure'], {
    DEGEND: degend,
    LOCALNET_HOME: join(STATE_DIR, 'degen-home'),
    LOCALNET_BRIDGE_PARAMS: join(STATE_DIR, 'bridge-params.json'),
  });
}

/** Process runtime: drop the attester tables left by an earlier run in STAND_DATABASE_URL. */
async function resetDatabase(url: string): Promise<void> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await sql`drop schema if exists bridge cascade`;
  } finally {
    await sql.end();
  }
}

// ------------------------------------------------------------------------------------------------ commands

async function up(): Promise<void> {
  const rt = runtime();
  if (!existsSync(PROGRAM_SO))
    throw new Error(
      'contracts/solana-bridge/target/deploy/degen_bridge.so is missing: run `anchor build` (SETUP.md)',
    );
  await down(true);
  writeState(rt);
  const ep = hostEndpoints();
  if (rt === 'compose') {
    compose(['up', '-d', '--wait', 'anvil', 'solana', 'postgres', 'degend']);
  } else {
    if (!process.env.STAND_DATABASE_URL)
      throw new Error('STAND_RUNTIME=process needs STAND_DATABASE_URL');
    await resetDatabase(ep.databaseUrl);
    startNodesProcess();
  }
  await waitFor('anvil', ep.evmRpc, { method: 'eth_chainId' });
  await waitFor('solana', ep.solanaRpc, { method: 'getHealth' });
  await waitFor(
    'degend',
    `${ep.degenNetwork.rest}/cosmos/base/tendermint/v1beta1/blocks/latest`,
    null,
    (b) => {
      const h = Number(
        (b as { block?: { header?: { height?: string } } }).block?.header?.height ?? 0,
      );
      return h >= 2;
    },
  );
  await setupEvm(ep);
  await setupSolana(ep);
  await setupDegen(ep);
  if (rt === 'compose')
    compose([
      '--profile',
      'attesters',
      'up',
      '-d',
      // STAND_BUILD=false reuses an existing degen-bridge-attester:stand image (CI cache, offline hosts).
      ...(process.env.STAND_BUILD === 'false' ? [] : ['--build']),
      'attester-1',
      'attester-2',
      'attester-3',
    ]);
  else for (const a of ATTESTERS) startAttester(a.index);
  for (const [i, m] of ep.metrics.entries())
    await waitFor(`attester-${i + 1}`, m, null, () => true, 180_000);
  log('ready: run `pnpm --filter @degen/bridge-stand scenarios`');
}

async function down(quiet = false): Promise<void> {
  if (existsSync(COMPOSE_FILE) && runtime() === 'compose') {
    if (!existsSync(join(STATE_DIR, 'attester-1.env'))) writeState('compose');
    compose(['--profile', 'attesters', 'down', '-v', '--remove-orphans']);
  }
  killAll();
  rmSync(STATE_DIR, { recursive: true, force: true });
  if (!quiet) log('stopped and cleaned');
}

const cmd = process.argv[2] ?? 'up';
const run =
  cmd === 'up'
    ? up()
    : cmd === 'down'
      ? down()
      : cmd === 'env'
        ? Promise.resolve(writeState(runtime()))
        : null;
if (!run) {
  console.error('usage: tsx stand.ts up|down|env');
  process.exit(2);
}
run.catch((e: unknown) => {
  console.error(`[stand] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
