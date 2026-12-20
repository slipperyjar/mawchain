import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_PORTS, ENDPOINTS } from '@degen/config';
import { describe, expect, it } from 'vitest';
import {
  COMPOSE_FILE,
  appRows,
  detectProfiles,
  formatTable,
  localSettings,
  postgresUrl,
  serviceRows,
} from '../lib/stack-config.ts';
import { probesFor } from '../lib/wait-all.ts';

function rootWith(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'degen-localnet-'));
  for (const f of files) {
    mkdirSync(join(root, f, '..'), { recursive: true });
    writeFileSync(join(root, f), 'FROM scratch\n');
  }
  return root;
}

describe('profile detection', () => {
  it('starts only the base services before P01', () => {
    expect(detectProfiles(rootWith([]), undefined)).toEqual([]);
  });

  it('enables chain once chain/Dockerfile exists, data once both service Dockerfiles exist', () => {
    expect(detectProfiles(rootWith(['chain/Dockerfile']), undefined)).toEqual(['chain']);
    expect(
      detectProfiles(rootWith(['chain/Dockerfile', 'services/indexer/Dockerfile']), undefined),
    ).toEqual(['chain']);
    expect(
      detectProfiles(
        rootWith(['chain/Dockerfile', 'services/indexer/Dockerfile', 'services/api/Dockerfile']),
        undefined,
      ),
    ).toEqual(['chain', 'data']);
  });

  it('honours DEV_STACK_PROFILES', () => {
    const root = rootWith([]);
    expect(detectProfiles(root, 'data, chain')).toEqual(['chain', 'data']);
    expect(detectProfiles(root, 'none')).toEqual([]);
    expect(() => detectProfiles(root, 'evm')).toThrow(/unknown profile/);
    expect(() => detectProfiles(root, 'data')).toThrow(/needs profile "chain"/);
  });

  it('maps profiles to health probes', () => {
    expect(probesFor([])).toEqual(['postgres', 'redis']);
    expect(probesFor(['chain', 'data'])).toEqual(['postgres', 'redis', 'rpc', 'api']);
  });
});

describe('settings and URL table', () => {
  it('uses the compose defaults and validates overrides', () => {
    expect(localSettings({})).toEqual({
      pgUser: 'degen',
      pgPassword: 'degen',
      pgPort: 5432,
      redisPort: 6379,
      waitTimeoutSec: 180,
    });
    expect(localSettings({ LOCALNET_PG_PORT: '15432', LOCALNET_PG_PASSWORD: 'p@ss' }).pgPort).toBe(
      15432,
    );
    expect(postgresUrl(localSettings({ LOCALNET_PG_PASSWORD: 'p@ss' }))).toBe(
      'postgres://degen:p%40ss@127.0.0.1:5432/degen_indexer',
    );
    expect(() => localSettings({ LOCALNET_PG_PORT: 'abc' })).toThrow(/LOCALNET_PG_PORT/);
  });

  it('takes chain/API URLs and app ports from @degen/config', () => {
    const rows = serviceRows(localSettings({}));
    expect(rows.find((r) => r.id === 'rpc')?.url).toBe(ENDPOINTS.local.rpc);
    expect(rows.find((r) => r.id === 'apiWs')?.url).toBe(ENDPOINTS.local.apiWs);
    expect(appRows()).toHaveLength(Object.keys(APP_PORTS).length);
    expect(appRows().find((a) => a.app === 'wallet')).toEqual({
      app: 'wallet',
      url: `http://localhost:${APP_PORTS.wallet}`,
      dir: 'apps/wallet-web',
    });
  });

  it('formats an aligned table', () => {
    expect(formatTable(['A', 'BB'], [['xxx', 'y']])).toBe('A    BB\n───  ──\nxxx  y');
  });
});

const hasCompose = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' }).status === 0;

describe.skipIf(!hasCompose)('docker-compose.yml', () => {
  it('is valid with every profile enabled', () => {
    const r = spawnSync(
      'docker',
      [
        'compose',
        '-f',
        COMPOSE_FILE,
        '--profile',
        'chain',
        '--profile',
        'data',
        'config',
        '--services',
      ],
      { encoding: 'utf8' },
    );
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split('\n').sort()).toEqual([
      'api',
      'degend',
      'indexer',
      'postgres',
      'redis',
    ]);
  });

  it('starts only postgres and redis without profiles', () => {
    const r = spawnSync('docker', ['compose', '-f', COMPOSE_FILE, 'config', '--services'], {
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split('\n').sort()).toEqual(['postgres', 'redis']);
  });

  it('passes the generated chain identity to the chain and data services', () => {
    const r = spawnSync(
      'docker',
      [
        'compose',
        '-f',
        COMPOSE_FILE,
        '--profile',
        'chain',
        '--profile',
        'data',
        'config',
        '--format',
        'json',
      ],
      {
        encoding: 'utf8',
      },
    );
    expect(r.status, r.stderr).toBe(0);
    const cfg = JSON.parse(r.stdout) as {
      services: Record<string, { environment?: Record<string, string> }>;
    };
    for (const svc of ['degend', 'indexer', 'api']) {
      expect(cfg.services[svc]?.environment?.DEGEN_CHAIN_ID).toBe(ENDPOINTS.local.chainId);
    }
  });
});
