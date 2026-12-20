/**
 * The chain clock (P15 §3): mint timers follow the time of the latest block, not the device clock.
 * Each `status` update (REST, then WS every 2 s) gives `blockTime`; the offset to the device clock
 * is the largest of the recent samples (the one with the least delivery lag), so a device whose
 * clock is minutes off still counts down to the moment the chain opens the phase.
 */
import { useNetworkStatus } from '@degen/react';
import { useNow } from '@degen/ui';
import { useEffect, useSyncExternalStore } from 'react';

const SAMPLES = 8;
let samples: number[] = [];
let lastBlockTime = 0;
const subs = new Set<() => void>();

/** Feeds a block time seen at `receivedAt` (device ms). Exported for tests. */
export function addClockSample(blockTime: number, receivedAt: number): void {
  if (!Number.isFinite(blockTime) || blockTime <= 0 || blockTime === lastBlockTime) return;
  lastBlockTime = blockTime;
  samples = [...samples, blockTime - receivedAt].slice(-SAMPLES);
  subs.forEach((f) => f());
}

/** Device → chain offset in ms (null until the first block time arrives). */
export function clockOffset(): number | null {
  return samples.length ? Math.max(...samples) : null;
}

/** Chain time now (device clock plus the offset; the device clock until the first sample). */
export function chainNow(): number {
  return Date.now() + (clockOffset() ?? 0);
}

export function resetClock(): void {
  samples = [];
  lastBlockTime = 0;
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};

export function useChainClock(periodMs = 1000): {
  now: number;
  synced: boolean;
  height: number | null;
  /** time of the latest block (ms), null until known: what a simulation or CheckTx sees */
  blockTime: number | null;
} {
  const { status } = useNetworkStatus();
  useEffect(() => {
    if (status?.blockTime) addClockSample(status.blockTime, Date.now());
  }, [status?.blockTime]);
  const offset = useSyncExternalStore(subscribe, clockOffset, clockOffset);
  const local = useNow(periodMs);
  return {
    now: local + (offset ?? 0),
    synced: offset !== null,
    height: status?.height ?? null,
    blockTime: status?.blockTime || null,
  };
}
