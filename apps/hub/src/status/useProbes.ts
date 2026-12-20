/** Polls every public service every 15 s through `@degen/sdk/health` (no direct fetch in apps). */
import { useQuery } from '@tanstack/react-query';
import { probeApiHealth, probeHttp, probeRpc, serviceUrls } from '@degen/sdk/health';
import { useMemo } from 'react';
import { bridgeState, useBridgeModule } from '../data/bridge.ts';
import { useNetworkStatus } from '../data/network.ts';
import { usePeersManifest } from '../sections/Network.tsx';
import { buildRows, restHeight, type ProbeRound, type StatusRow } from './model.ts';

export const POLL_MS = 15_000;
export const REST_LATEST_PATH = '/cosmos/base/tendermint/v1beta1/blocks/latest';

/** Public RPC list: the configured endpoint plus every RPC in the live manifest. */
export function rpcList(configured: string, fromManifest: readonly string[]): string[] {
  const norm = (u: string) => u.replace(/\/+$/, '');
  return [...new Set([configured, ...fromManifest].map(norm))];
}

export function useProbes(): { rows: StatusRow[]; checkedAt: number | null; fetching: boolean } {
  const urls = serviceUrls();
  const manifest = usePeersManifest();
  const rpcs = useMemo(
    () => rpcList(urls.rpc, manifest.data?.manifest.endpoints.rpc ?? []),
    [urls.rpc, manifest.data],
  );
  const { status } = useNetworkStatus();
  const bridge = bridgeState(useBridgeModule(), status);

  const q = useQuery({
    queryKey: ['hub', 'probes', rpcs],
    refetchInterval: POLL_MS,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const [rpcProbes, rest, api, faucet] = await Promise.all([
        Promise.all(rpcs.map((u) => probeRpc(u, { signal }))),
        probeHttp(urls.rest, REST_LATEST_PATH, { signal }),
        probeApiHealth(urls.api, { signal }),
        probeHttp(urls.faucetApi, '/status', { signal }),
      ]);
      return {
        at: Date.now(),
        rpcs: rpcProbes,
        rest: { ...rest, height: restHeight(rest.body) },
        api,
        faucet,
      };
    },
  });

  const rows = useMemo(() => {
    const round: ProbeRound = q.data
      ? { rpcs: q.data.rpcs, rest: q.data.rest, api: q.data.api, faucet: q.data.faucet, bridge }
      : { rpcs: [], rest: null, api: null, faucet: null, bridge };
    const built = buildRows(round);
    if (q.data) return built;
    // First round in flight: one "checking" row per service.
    const pending = (id: string, label: string, url: string): StatusRow => ({
      id,
      label,
      url,
      state: 'checking',
      height: null,
      lag: null,
      latencyMs: null,
      detail: 'checking',
    });
    return [
      ...rpcs.map((u) => pending(`rpc:${u}`, `RPC ${u.replace(/^[a-z]+:\/\//, '')}`, u)),
      pending('rest', 'REST gateway', urls.rest),
      pending('api', 'Indexer API', urls.api),
      pending('faucet', 'Faucet', urls.faucetApi),
      ...built.filter((r) => r.id === 'bridge'),
    ];
  }, [q.data, bridge, rpcs, urls.rest, urls.api, urls.faucetApi]);

  return { rows, checkedAt: q.data?.at ?? null, fetching: q.isFetching };
}
