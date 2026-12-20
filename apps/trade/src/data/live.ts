/** Socket state as the kit's live dot (03 §5). */
import { useEffect, useState } from 'react';
import type { SocketStatus } from '@degen/sdk';
import type { LiveStatus } from '@degen/ui';
import { useTerminal } from '../terminal/context';

export function liveOf(s: SocketStatus): LiveStatus {
  if (s === 'open') return 'live';
  if (s === 'connecting' || s === 'reconnecting' || s === 'idle') return 'reconnecting';
  return 'offline';
}

export function useSocketLive(): LiveStatus {
  const { ws } = useTerminal();
  const [status, setStatus] = useState<SocketStatus>(ws.status);
  useEffect(() => ws.onStatus(setStatus), [ws]);
  return liveOf(status);
}
