/**
 * Get started (P16 §1.4): wallet → test DEGEN → deploy or ape a coin → claim a name. Each step has a
 * live state for the connected user, derived from the wallet and indexer data. Pure function +
 * one query hook, so the logic is tested without a network.
 */
import { useQuery } from '@tanstack/react-query';
import { useHub } from './hub-context.tsx';

export type StepId = 'wallet' | 'degen' | 'coin' | 'name';
export type StepState = 'done' | 'current' | 'todo' | 'checking';

export interface StepInput {
  /** a provider was found in this browser (Degen Wallet, Keplr or Leap) */
  walletDetected: boolean;
  /** connected address, null when not connected */
  address: string | null;
  /** native balance in base units; null while loading or unknown */
  nativeBalance: string | null;
  /** has traded on a curve/pool or deployed a coin; null while loading */
  hasCoinActivity: boolean | null;
  /** owns at least one active name; null while loading */
  hasName: boolean | null;
}

export interface Step {
  id: StepId;
  state: StepState;
}

export const STEP_ORDER: readonly StepId[] = ['wallet', 'degen', 'coin', 'name'];

/** Done flags per step; the first step that is not done is `current`. */
export function deriveSteps(i: StepInput): Step[] {
  const connected = i.address !== null;
  const done: Record<StepId, boolean | null> = {
    wallet: i.walletDetected || connected,
    degen: connected
      ? i.nativeBalance === null
        ? null
        : /^\d+$/.test(i.nativeBalance) && BigInt(i.nativeBalance) > 0n
      : false,
    coin: connected ? i.hasCoinActivity : false,
    name: connected ? i.hasName : false,
  };
  let currentTaken = false;
  return STEP_ORDER.map((id) => {
    const d = done[id];
    if (d === true) return { id, state: 'done' as const };
    if (d === null) return { id, state: 'checking' as const };
    if (!currentTaken) {
      currentTaken = true;
      return { id, state: 'current' as const };
    }
    return { id, state: 'todo' as const };
  });
}

export interface AddressProgress {
  nativeBalance: string | null;
  hasCoinActivity: boolean | null;
  hasName: boolean | null;
}

/** Indexer data behind steps 2–4 for an address (display only; nothing is signed here). */
export function useAddressProgress(address: string | null): AddressProgress {
  const { api } = useHub();
  const q = useQuery({
    queryKey: ['hub', 'progress', address],
    enabled: address !== null,
    refetchInterval: 15_000,
    queryFn: async ({ signal }) => {
      const addr = address as string;
      const [portfolio, trades, created, names] = await Promise.all([
        api.portfolio(addr, signal),
        api.walletTrades(addr, { limit: 1 }, signal),
        api.created(addr, signal),
        api.namesByOwner(addr, signal),
      ]);
      return {
        nativeBalance: portfolio.native,
        hasCoinActivity: trades.items.length > 0 || created.length > 0,
        hasName: names.some((n) => !n.inGrace && n.expiresAt > Date.now()),
      };
    },
  });
  return q.data ?? { nativeBalance: null, hasCoinActivity: null, hasName: null };
}
