import { ENDPOINTS } from '@degen/config';
import { checkApi, checkPostgres, checkRedis, checkRpc, waitFor } from './health.ts';
import type { Check, CheckResult } from './health.ts';
import { INDEXER_DB, postgresUrl } from './stack-config.ts';
import type { LocalSettings, Profile } from './stack-config.ts';

export type Probe = 'postgres' | 'redis' | 'rpc' | 'api';

export function probesFor(profiles: Profile[]): Probe[] {
  return [
    'postgres',
    'redis',
    ...(profiles.includes('chain') ? (['rpc'] as const) : []),
    ...(profiles.includes('data') ? (['api'] as const) : []),
  ];
}

export function probeCheck(probe: Probe, s: LocalSettings): Check {
  const ep = ENDPOINTS.local;
  switch (probe) {
    case 'postgres':
      return () => checkPostgres(postgresUrl(s), INDEXER_DB);
    case 'redis':
      return () => checkRedis('127.0.0.1', s.redisPort);
    case 'rpc':
      return () => checkRpc(ep.rpc, ep.chainId);
    case 'api':
      return () => checkApi(ep.api, ep.chainId);
  }
}

/** Waits for all probes in parallel. */
export async function waitAll(
  probes: Probe[],
  s: LocalSettings,
  log: (line: string) => void = console.log,
): Promise<Map<Probe, CheckResult>> {
  const timeoutMs = s.waitTimeoutSec * 1_000;
  const entries = await Promise.all(
    probes.map(async (probe) => {
      const result = await waitFor(probeCheck(probe, s), {
        timeoutMs,
        onAttempt: (r, attempt) => {
          if (!r.ok && attempt % 10 === 1) log(`  … waiting for ${probe}: ${r.detail}`);
        },
      });
      log(`  ${result.ok ? '✓' : '✗'} ${probe}: ${result.detail}`);
      return [probe, result] as const;
    }),
  );
  return new Map(entries);
}
