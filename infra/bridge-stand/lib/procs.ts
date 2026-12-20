/**
 * Process control of the stand, shared by `stand.ts` and the scenarios (which stop and restart an
 * attester). Process runtime: detached children with logs in .stand/<name>.log and pids in
 * .stand/pids.json. Compose runtime: `docker compose` on docker-compose.yml.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ATTESTERS } from './keys.ts';
import { bridgeNetwork } from '@degen/config';
import { REPO_ROOT, STAND_DIR, STATE_DIR, attesterEnv, runtime } from './stand-env.ts';

export const COMPOSE_FILE = join(STAND_DIR, 'docker-compose.yml');
const PIDS = join(STATE_DIR, 'pids.json');

const log = (msg: string) => console.log(`[stand] ${msg}`);

function solanaProgramId(): string {
  const c = bridgeNetwork('local').chains.find((x) => x.kind === 'solana');
  if (!c?.bridgeAddress) throw new Error('bridge.json has no local Solana program');
  return c.bridgeAddress;
}

export function compose(args: string[]): void {
  const full = ['compose', '-f', COMPOSE_FILE, ...args];
  log(`$ docker ${full.join(' ')}`);
  const r = spawnSync('docker', full, {
    stdio: 'inherit',
    env: { ...process.env, STAND_SOLANA_PROGRAM_ID: solanaProgramId() },
  });
  if (r.status !== 0) throw new Error(`docker compose ${args[0]} failed`);
}

function readPids(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(PIDS, 'utf8')) as Record<string, number>;
  } catch {
    return {};
  }
}

/** Starts a detached child whose output goes to .stand/<name>.log. */
export function launch(
  name: string,
  cmd: string,
  args: string[],
  env: Record<string, string> = {},
): number {
  mkdirSync(STATE_DIR, { recursive: true });
  const out = openSync(join(STATE_DIR, `${name}.log`), 'a');
  const child = spawn(cmd, args, {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', out, out],
    detached: true,
  });
  child.unref();
  if (!child.pid) throw new Error(`could not start ${name}`);
  writeFileSync(PIDS, JSON.stringify({ ...readPids(), [name]: child.pid }));
  log(`started ${name} (pid ${child.pid}, log .stand/${name}.log)`);
  return child.pid;
}

/** Stops one launched child (its whole process group). */
export function kill(name: string): void {
  const pids = readPids();
  const pid = pids[name];
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  writeFileSync(
    PIDS,
    JSON.stringify(Object.fromEntries(Object.entries(pids).filter(([n]) => n !== name))),
  );
}

/** Stops every launched child and the Solana container of the process runtime. */
export function killAll(): void {
  for (const name of Object.keys(readPids())) kill(name);
  spawnSync('docker', ['rm', '-f', 'degen-bridge-stand-solana'], { stdio: 'ignore' });
  rmSync(PIDS, { force: true });
}

export function startAttester(index: number): void {
  const a = ATTESTERS.find((x) => x.index === index);
  if (!a) throw new Error(`no attester ${index}`);
  if (runtime() === 'compose') {
    compose(['--profile', 'attesters', 'up', '-d', `attester-${index}`]);
    return;
  }
  launch(
    `attester-${index}`,
    'pnpm',
    ['--filter', '@degen/service-bridge-attester', 'start'],
    attesterEnv(a, 'process'),
  );
}

export function stopAttester(index: number): void {
  if (runtime() === 'compose') compose(['--profile', 'attesters', 'stop', `attester-${index}`]);
  else kill(`attester-${index}`);
}
