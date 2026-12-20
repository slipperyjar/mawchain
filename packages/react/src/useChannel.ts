import { useEffect, useRef } from 'react';
import type { GapInfo } from '@degen/sdk';
import type { WsChannel, WsData } from '@degen/types';
import { useDegen } from './context.tsx';

/**
 * Subscribes to an indexer WS channel for the lifetime of the component (02 §4). The handler may
 * change on every render; the subscription only follows `ch`. Pass `null` to pause.
 */
export function useChannel<C extends WsChannel>(
  ch: C | null,
  handler: (data: WsData<C>, meta: { seq: number; ts: number }) => void,
  onGap?: (gap: GapInfo) => void,
): void {
  const { ws } = useDegen();
  const handlerRef = useRef(handler);
  const gapRef = useRef(onGap);
  handlerRef.current = handler;
  gapRef.current = onGap;
  useEffect(() => {
    if (!ch) return;
    return ws.subscribe(ch, (data, meta) => handlerRef.current(data, meta), {
      onGap: (g) => gapRef.current?.(g),
    });
  }, [ws, ch]);
}
