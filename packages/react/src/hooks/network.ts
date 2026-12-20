import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NetworkStatus } from '@degen/types';
import { useDegen } from '../context.tsx';
import { degenKeys } from '../keys.ts';
import { useChannel } from '../useChannel.ts';

/** Height, TPS, validators, indexer lag (REST, then live over WS `status` every 2 s). */
export function useNetworkStatus() {
  const { api, ws } = useDegen();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: degenKeys.status(),
    queryFn: ({ signal }) => api.status(signal),
    refetchInterval: 30_000,
  });
  useChannel('status', (s) => qc.setQueryData<NetworkStatus>(degenKeys.status(), s));
  return { ...query, status: query.data ?? null, socket: ws.status };
}
