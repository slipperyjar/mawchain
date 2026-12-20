/**
 * Bridge state for the hub (P16 §1.6, /status): x/bridge ships in testnet β (P14). Until the chain
 * answers `GET /degen/bridge/v1/params` the hub says "not launched" instead of showing a fake status;
 * once the module exists, the pause flag comes from the indexer `NetworkStatus.paused.bridge`.
 */
import { useQuery } from '@tanstack/react-query';
import { probeHttp } from '@degen/sdk/health';
import type { NetworkStatus } from '@degen/types';
import { useHub } from './hub-context.tsx';

export const BRIDGE_PARAMS_PATH = '/degen/bridge/v1/params';

export type BridgeState = 'checking' | 'not-launched' | 'operational' | 'paused' | 'unknown';

/** What the chain REST says about x/bridge. */
export type BridgeModule = 'checking' | 'live' | 'absent' | 'unreachable';

export function bridgeState(module: BridgeModule, status: NetworkStatus | null): BridgeState {
  if (module === 'checking') return 'checking';
  if (module === 'absent') return 'not-launched';
  if (module === 'unreachable' || !status) return 'unknown';
  return status.paused.bridge ? 'paused' : 'operational';
}

/** `absent` when the chain has no x/bridge (404/501 from the gateway). */
export function useBridgeModule(): BridgeModule {
  const { network } = useHub();
  const q = useQuery({
    queryKey: ['hub', 'bridge-module', network.rest],
    queryFn: async ({ signal }) => {
      const r = await probeHttp(network.rest, BRIDGE_PARAMS_PATH, { signal });
      if (r.ok) return true;
      if (r.httpStatus === 404 || r.httpStatus === 501) return false;
      throw new Error(r.error ?? 'chain REST unavailable');
    },
    staleTime: 5 * 60_000,
    retry: 2,
  });
  if (q.isError) return 'unreachable';
  if (q.data === undefined) return 'checking';
  return q.data ? 'live' : 'absent';
}

export const BRIDGE_TEXT: Record<BridgeState, { label: string; note: string }> = {
  checking: { label: 'Checking', note: 'Asking the chain for the bridge module.' },
  'not-launched': {
    label: 'Not launched',
    note: 'Ships in testnet β (milestone M3): Solana devnet and Base Sepolia.',
  },
  operational: {
    label: 'Operational',
    note: 'Federated testnet bridge. Do not send mainnet assets.',
  },
  paused: { label: 'Paused', note: 'Transfers are paused by the guardian. Check back later.' },
  unknown: { label: 'Unknown', note: 'The chain or indexer status is unavailable right now.' },
};
