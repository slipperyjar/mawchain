import type { ApiHealthProbe, HttpProbe, RpcProbe } from '@degen/sdk/health';
import { describe, expect, it } from 'vitest';
import { bridgeState } from '../src/data/bridge.ts';
import {
  LAG_DEGRADED,
  buildRows,
  overall,
  restHeight,
  type ProbeRound,
} from '../src/status/model.ts';
import { rpcList } from '../src/status/useProbes.ts';

const rpc = (url: string, height: number | null, over: Partial<RpcProbe> = {}): RpcProbe => ({
  url,
  ok: height !== null,
  latencyMs: height === null ? null : 40,
  error: height === null ? 'unreachable' : null,
  height,
  latestBlockTime: null,
  catchingUp: false,
  network: 'degen-testnet-1',
  version: '0.38',
  ...over,
});
const http = (url: string, ok: boolean, body: unknown = null): HttpProbe => ({
  url,
  ok,
  latencyMs: ok ? 30 : null,
  error: ok ? null : 'unreachable',
  httpStatus: ok ? 200 : null,
  body,
});
const api = (over: Partial<ApiHealthProbe> = {}): ApiHealthProbe => ({
  url: 'https://api/healthz',
  ok: true,
  latencyMs: 20,
  error: null,
  httpStatus: 200,
  db: 'ok',
  redis: 'ok',
  rpc: 'ok',
  indexerHeight: 1000,
  indexerLagBlocks: 0,
  missingEnv: [],
  ...over,
});
const round = (over: Partial<ProbeRound> = {}): ProbeRound => ({
  rpcs: [rpc('https://rpc.a', 1000)],
  rest: { ...http('https://rest', true), height: 1000 },
  api: api(),
  faucet: http('https://faucet/api', true, { off: false }),
  bridge: 'not-launched',
  ...over,
});
const byId = (rows: ReturnType<typeof buildRows>) => Object.fromEntries(rows.map((r) => [r.id, r]));

describe('status model', () => {
  it('all green: operational, not-launched bridge does not count', () => {
    const rows = buildRows(round());
    expect(rows.map((r) => r.state)).toEqual([
      'operational',
      'operational',
      'operational',
      'operational',
      'not-launched',
    ]);
    expect(overall(rows)).toBe('operational');
  });

  it('computes lag against the best height and marks laggards degraded', () => {
    const rows = byId(
      buildRows(
        round({
          rpcs: [rpc('https://rpc.a', 1000), rpc('https://rpc.b', 1000 - LAG_DEGRADED - 1)],
        }),
      ),
    );
    expect(rows['rpc:https://rpc.b']).toMatchObject({ lag: LAG_DEGRADED + 1, state: 'degraded' });
    expect(rows['rpc:https://rpc.a']).toMatchObject({ lag: 0, state: 'operational' });
  });

  it('all public RPCs down is an outage; one down is degraded', () => {
    expect(overall(buildRows(round({ rpcs: [rpc('https://rpc.a', null)] })))).toBe('outage');
    expect(
      overall(buildRows(round({ rpcs: [rpc('https://rpc.a', 1000), rpc('https://rpc.b', null)] }))),
    ).toBe('degraded');
  });

  it('faucet with claims paused is degraded; API missing optional env is degraded', () => {
    const rows = byId(
      buildRows(
        round({
          faucet: http('https://faucet/api', true, { off: true }),
          api: api({ ok: false, httpStatus: 503, error: 'degraded', missingEnv: ['X_CLIENT_ID'] }),
        }),
      ),
    );
    expect(rows['faucet']).toMatchObject({ state: 'degraded', detail: 'claims paused' });
    expect(rows['api']!.state).toBe('degraded');
    expect(rows['api']!.detail).toMatch(/1 optional feature/);
  });

  it('database down makes the indexer API down', () => {
    const rows = byId(
      buildRows(round({ api: api({ ok: false, httpStatus: 503, db: 'down', error: 'db down' }) })),
    );
    expect(rows['api']).toMatchObject({ state: 'down', detail: 'db down' });
  });

  it('bridge states map to rows; an unreachable chain never shows a fake "down"', () => {
    const status = { paused: { bridge: true } } as never;
    expect(bridgeState('checking', null)).toBe('checking');
    expect(bridgeState('absent', status)).toBe('not-launched');
    expect(bridgeState('unreachable', status)).toBe('unknown');
    expect(bridgeState('live', null)).toBe('unknown');
    expect(bridgeState('live', status)).toBe('paused');
    expect(byId(buildRows(round({ bridge: 'paused' })))['bridge']!.state).toBe('degraded');
    expect(byId(buildRows(round({ bridge: 'unknown' })))['bridge']!.state).toBe('checking');
  });

  it('everything still checking gives a checking verdict', () => {
    const rows = buildRows({ rpcs: [], rest: null, api: null, faucet: null, bridge: 'checking' });
    expect(overall(rows)).toBe('checking');
  });

  it('restHeight reads the gateway answer and rejects garbage', () => {
    expect(restHeight({ block: { header: { height: '77' } } })).toBe(77);
    expect(restHeight({ block: { header: { height: 77 } } })).toBeNull();
    expect(restHeight(null)).toBeNull();
  });

  it('rpcList puts the configured RPC first and de-duplicates manifest entries', () => {
    expect(rpcList('https://rpc.a', ['https://rpc.b/', 'https://rpc.a', 'https://rpc.b'])).toEqual([
      'https://rpc.a',
      'https://rpc.b',
    ]);
  });
});
