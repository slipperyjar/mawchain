/** Indexer WS state for the live dot: chem while open, amber `[ RECONNECTING ]` otherwise (03 §5). */
import { useDegen } from '@degen/react';
import type { SocketStatus } from '@degen/sdk';
import type { LiveStatus } from '@degen/ui';
import { useSyncExternalStore } from 'react';

export function liveStatusOf(s: SocketStatus): LiveStatus {
  if (s === 'open') return 'live';
  if (s === 'closed') return 'offline';
  return 'reconnecting';
}

export function useSocketStatus(): LiveStatus {
  const { ws } = useDegen();
  const s = useSyncExternalStore(
    (cb) => ws.onStatus(() => cb()),
    () => ws.status,
  );
  return liveStatusOf(s);
}
