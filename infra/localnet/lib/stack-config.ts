import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIRS, APP_PORTS, ENDPOINTS } from '@degen/config';
import type { AppName } from '@degen/config';

export const LOCALNET_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(LOCALNET_DIR, '..', '..');
export const COMPOSE_FILE = join(LOCALNET_DIR, 'docker-compose.yml');
export const INDEXER_DB = 'degen_indexer';

export const PROFILES = ['chain', 'data'] as const;
export type Profile = (typeof PROFILES)[number];

/** Files whose presence means a profile has something to run (P01 → chain, P06 → data). */
export const PROFILE_MARKERS: Record<Profile, string[]> = {
  chain: ['chain/Dockerfile'],
  data: ['services/indexer/Dockerfile', 'services/api/Dockerfile'],
};

export const PROFILE_BLOCK: Record<Profile, string> = { chain: 'P01', data: 'P06' };

/**
 * Profiles to start: `DEV_STACK_PROFILES` ("chain data", "chain,data", or "none") wins;
 * otherwise every profile whose marker files exist. `data` always needs `chain`.
 */
export function detectProfiles(root: string, override: string | undefined): Profile[] {
  let profiles: Profile[];
  if (override !== undefined && override.trim() !== '') {
    const names = override.split(/[\s,]+/).filter(Boolean);
    if (names.length === 1 && names[0] === 'none') return [];
    for (const n of names) {
      if (!(PROFILES as readonly string[]).includes(n)) {
        throw new Error(
          `DEV_STACK_PROFILES: unknown profile "${n}" (known: ${PROFILES.join(', ')}, none)`,
        );
      }
    }
    profiles = [...new Set(names as Profile[])];
  } else {
    profiles = PROFILES.filter((p) => PROFILE_MARKERS[p].every((f) => existsSync(join(root, f))));
  }
  if (profiles.includes('data') && !profiles.includes('chain')) {
    throw new Error('profile "data" (indexer + api) needs profile "chain" (degend)');
  }
  return PROFILES.filter((p) => profiles.includes(p));
}

export interface LocalSettings {
  pgUser: string;
  pgPassword: string;
  pgPort: number;
  redisPort: number;
  waitTimeoutSec: number;
}

function intOr(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0)
    throw new Error(`${name} must be a positive integer, got "${value}"`);
  return n;
}

/** Same defaults as docker-compose.yml (`${VAR:-default}`). */
export function localSettings(env: NodeJS.ProcessEnv): LocalSettings {
  return {
    pgUser: env.LOCALNET_PG_USER || 'degen',
    pgPassword: env.LOCALNET_PG_PASSWORD || 'degen',
    pgPort: intOr(env.LOCALNET_PG_PORT, 5432, 'LOCALNET_PG_PORT'),
    redisPort: intOr(env.LOCALNET_REDIS_PORT, 6379, 'LOCALNET_REDIS_PORT'),
    waitTimeoutSec: intOr(env.LOCALNET_WAIT_TIMEOUT, 180, 'LOCALNET_WAIT_TIMEOUT'),
  };
}

/** Loads repo `.env` and `infra/localnet/.env` if present; real env vars always win. */
export function loadEnvFiles(root: string = REPO_ROOT): void {
  for (const file of [join(root, 'infra/localnet/.env'), join(root, '.env')]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

export function postgresUrl(s: LocalSettings): string {
  return `postgres://${encodeURIComponent(s.pgUser)}:${encodeURIComponent(s.pgPassword)}@127.0.0.1:${s.pgPort}/${INDEXER_DB}`;
}

export type ServiceId = 'postgres' | 'redis' | 'rpc' | 'rest' | 'grpc' | 'api' | 'apiWs';

export interface ServiceRow {
  id: ServiceId;
  name: string;
  url: string;
  profile: Profile | null;
}

export function serviceRows(s: LocalSettings): ServiceRow[] {
  const ep = ENDPOINTS.local;
  return [
    {
      id: 'postgres',
      name: 'Postgres',
      url: `postgres://127.0.0.1:${s.pgPort}/${INDEXER_DB}`,
      profile: null,
    },
    { id: 'redis', name: 'Redis', url: `redis://127.0.0.1:${s.redisPort}`, profile: null },
    { id: 'rpc', name: 'CometBFT RPC', url: ep.rpc, profile: 'chain' },
    { id: 'rest', name: 'REST (LCD)', url: ep.rest, profile: 'chain' },
    { id: 'grpc', name: 'gRPC', url: '127.0.0.1:9090', profile: 'chain' },
    { id: 'api', name: 'Indexer API', url: `${ep.api}/v1`, profile: 'data' },
    { id: 'apiWs', name: 'Indexer WS', url: ep.apiWs, profile: 'data' },
  ];
}

export function appRows(): Array<{ app: AppName; url: string; dir: string }> {
  return (Object.keys(APP_PORTS) as AppName[]).map((app) => ({
    app,
    url: `http://localhost:${APP_PORTS[app]}`,
    dir: APP_DIRS[app],
  }));
}

/** Renders a plain monospace table. */
export function formatTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]) =>
    cells
      .map((c, i) => c.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd();
  return [line(headers), line(widths.map((w) => '─'.repeat(w))), ...rows.map(line)].join('\n');
}
