import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NetworkStatus } from '@degen/types';
import type { LiveStatus, NetworkState } from '@degen/ui';
import type { SocketStatus } from '@degen/sdk/core';
import { useHub, useHubChannel, useSocketStatus } from './hub-context.tsx';

export const STATUS_KEY = ['hub', 'status'] as const;

/** Chem dot state from the socket (03 §5): amber `[ RECONNECTING ]` only after a drop. */
export function liveStatus(socket: SocketStatus, hasData: boolean): LiveStatus {
  if (socket === 'reconnecting') return 'reconnecting';
  if (socket === 'closed') return hasData ? 'reconnecting' : 'offline';
  return 'live';
}

/** `NetworkStatus` from REST, then live over WS `status` every 2 s (02 §4). */
export function useNetworkStatus() {
  const { api } = useHub();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: STATUS_KEY,
    queryFn: ({ signal }) => api.status(signal),
    refetchInterval: 30_000,
  });
  useHubChannel('status', (s) => qc.setQueryData<NetworkStatus>(STATUS_KEY, s));
  return { status: query.data ?? null, error: query.error, isLoading: query.isLoading };
}

/** Everything the chrome needs: chain id, height, dot state. */
export function useNetworkState(): NetworkState & { data: NetworkStatus | null } {
  const { network } = useHub();
  const { status } = useNetworkStatus();
  const socket = useSocketStatus();
  return {
    chainId: status?.chainId ?? network.chainId,
    height: status?.height ?? null,
    status: liveStatus(socket, status !== null),
    data: status,
  };
}
