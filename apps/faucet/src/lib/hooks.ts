/**
 * Faucet data on React Query: public status, the session's eligibility, and one claim followed from
 * `queued` to `confirmed` (or `failed`). The client only sends the intent; the amount comes back
 * from the server.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DegenFaucet } from '@degen/sdk';
import type { FaucetClaim } from '@degen/types';

export const FaucetContext = createContext<DegenFaucet | null>(null);

export function useFaucet(): DegenFaucet {
  const f = useContext(FaucetContext);
  if (!f) throw new Error('useFaucet needs <FaucetContext.Provider>');
  return f;
}

export const faucetKeys = {
  status: ['faucet', 'status'] as const,
  me: (address: string | null) => ['faucet', 'me', address ?? 'signed-out'] as const,
};

export function useFaucetStatus() {
  const faucet = useFaucet();
  return useQuery({
    queryKey: faucetKeys.status,
    queryFn: ({ signal }) => faucet.status(signal),
    refetchInterval: 15_000,
  });
}

/** What a claim of the current session would get; keyed by the session address. */
export function useEligibility(sessionAddress: string | null) {
  const faucet = useFaucet();
  return useQuery({
    queryKey: faucetKeys.me(sessionAddress),
    queryFn: ({ signal }) => faucet.me(signal),
    refetchInterval: 30_000,
  });
}

/** Current time, ticking every `ms` while `active` (cooldown timers). */
export function useNow(ms = 1000, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, active]);
  return now;
}

export type ClaimPhase = 'idle' | 'submitting' | 'tracking' | 'done';

export interface ClaimFlow {
  phase: ClaimPhase;
  claim: FaucetClaim | null;
  error: unknown;
  start: (address: string, turnstileToken: string) => Promise<void>;
  reset: () => void;
}

/** Sends one claim and follows it; status and eligibility refresh when it ends. */
export function useClaimFlow(): ClaimFlow {
  const faucet = useFaucet();
  const qc = useQueryClient();
  const [phase, setPhase] = useState<ClaimPhase>('idle');
  const [claim, setClaim] = useState<FaucetClaim | null>(null);
  const [error, setError] = useState<unknown>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const start = useCallback(
    async (address: string, turnstileToken: string) => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      setError(null);
      setClaim(null);
      setPhase('submitting');
      try {
        const first = await faucet.claim({ address, turnstileToken });
        if (ctrl.signal.aborted) return;
        setClaim(first);
        setPhase('tracking');
        const last = await faucet.waitForClaim(first.id, {
          signal: ctrl.signal,
          onUpdate: (c) => !ctrl.signal.aborted && setClaim(c),
        });
        if (ctrl.signal.aborted) return;
        setClaim(last);
        setPhase('done');
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setError(e);
        setPhase('done');
      } finally {
        if (!ctrl.signal.aborted) {
          void qc.invalidateQueries({ queryKey: ['faucet'] });
        }
      }
    },
    [faucet, qc],
  );

  const reset = useCallback(() => {
    abort.current?.abort();
    setPhase('idle');
    setClaim(null);
    setError(null);
  }, []);

  return { phase, claim, error, start, reset };
}
