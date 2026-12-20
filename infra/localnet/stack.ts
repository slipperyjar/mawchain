import { spawnSync } from 'node:child_process';
import { ENDPOINTS } from '@degen/config';
import { waitAll, probesFor } from './lib/wait-all.ts';
import {
  COMPOSE_FILE,
  PROFILES,
  PROFILE_BLOCK,
  REPO_ROOT,
  appRows,
  detectProfiles,
  formatTable,
  loadEnvFiles,
  localSettings,
  serviceRows,
} from './lib/stack-config.ts';
import type { Profile } from './lib/stack-config.ts';

// Usage: tsx infra/localnet/stack.ts up|down|reset
//   up     start every available profile, wait for health, print the URL table
//   down   stop all containers (volumes are kept)
//   reset  stop all containers, delete volumes (chain state, genesis, DB), then `up`

function compose(args: string[], profiles: readonly Profile[]): void {
  const full = [
    'compose',
    '-f',
    COMPOSE_FILE,
    ...profiles.flatMap((p) => ['--profile', p]),
    ...args,
  ];
  console.log(`$ docker ${full.join(' ')}`);
  const r = spawnSync('docker', full, { stdio: 'inherit', cwd: REPO_ROOT });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    console.error(`docker compose exited with code ${r.status}`);
    process.exit(r.status ?? 1);
  }
}

function requireDocker(): void {
  const r = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(
      'Docker with the compose plugin is required: https://docs.docker.com/get-docker/',
    );
    process.exit(1);
  }
}

async function up(): Promise<void> {
  const settings = localSettings(process.env);
  const profiles = detectProfiles(REPO_ROOT, process.env.DEV_STACK_PROFILES);
  const skipped = PROFILES.filter((p) => !profiles.includes(p));
  console.log(`profiles: ${profiles.length ? profiles.join(', ') : '(base only)'}`);
  for (const p of skipped) console.log(`  skipped "${p}": its code arrives in ${PROFILE_BLOCK[p]}`);

  compose(
    [
      'up',
      '-d',
      '--build',
      '--remove-orphans',
      '--wait',
      '--wait-timeout',
      String(settings.waitTimeoutSec),
    ],
    profiles,
  );

  console.log('\nhealth:');
  const results = await waitAll(probesFor(profiles), settings);
  const failed = [...results].filter(([, r]) => !r.ok);

  const rows = serviceRows(settings).map((s) => {
    const enabled = s.profile === null || profiles.includes(s.profile);
    const probe =
      s.id === 'postgres' || s.id === 'redis' || s.id === 'rpc' || s.id === 'api'
        ? results.get(s.id)
        : undefined;
    const status = !enabled
      ? `not started (profile ${s.profile}, ${PROFILE_BLOCK[s.profile as Profile]})`
      : probe
        ? probe.ok
          ? 'up'
          : `DOWN: ${probe.detail}`
        : 'up';
    return [s.name, s.url, status];
  });

  console.log(`\nDegen localnet · chain ID ${ENDPOINTS.local.chainId}\n`);
  console.log(formatTable(['SERVICE', 'URL', 'STATUS'], rows));
  console.log('\nApps (start one with `pnpm --filter <package> dev` once its block has landed):\n');
  console.log(
    formatTable(
      ['APP', 'URL', 'FOLDER'],
      appRows().map((a) => [a.app, a.url, a.dir]),
    ),
  );

  if (failed.length > 0) {
    console.error(
      `\nunhealthy: ${failed.map(([p]) => p).join(', ')} — see \`docker compose -f ${COMPOSE_FILE} logs\``,
    );
    process.exit(1);
  }
}

loadEnvFiles();
requireDocker();
const command = process.argv[2];
switch (command) {
  case 'up':
    await up();
    break;
  case 'down':
    compose(['down', '--remove-orphans'], PROFILES);
    break;
  case 'reset':
    compose(['down', '--volumes', '--remove-orphans'], PROFILES);
    console.log(
      'volumes removed: chain state and genesis will be recreated, Postgres re-initialised',
    );
    await up();
    break;
  default:
    console.error('usage: stack.ts up|down|reset');
    process.exit(2);
}
