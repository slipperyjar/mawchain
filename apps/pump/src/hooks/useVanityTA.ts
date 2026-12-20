/**
 * Vanity Token Address (01 §2.3): as soon as the deploy form opens with a connected wallet, a Web
 * Worker grinds a salt whose TA ends with the launchpad's `required_ta_suffix`. A new account
 * (or `regrind()` after a deploy / ErrTaExists) restarts the search.
 */
import { grindSalt, randomSalt, deriveTA, toHex, type GrindWorkerLike } from '@degen/sdk';
import GrindWorker from '@degen/sdk/ta/worker?worker';
import { useCallback, useEffect, useRef, useState } from 'react';

export type VanityState =
  | { status: 'idle' }
  | { status: 'forging'; tries: number }
  | { status: 'ready'; ta: string; saltHex: string; tries: number; ms: number; creator: string }
  | { status: 'error'; message: string };

export function useVanityTA(creator: string | null, suffix: string | null) {
  const [state, setState] = useState<VanityState>({ status: 'idle' });
  const [round, setRound] = useState(0);
  const worker = useRef<Worker | null>(null);

  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!creator || suffix === null) {
      setState({ status: 'idle' });
      return;
    }
    const ctrl = new AbortController();
    const started = performance.now();
    if (suffix === '') {
      // Suffix turned off by governance: any random salt works.
      const salt = randomSalt();
      setState({
        status: 'ready',
        ta: deriveTA(creator, salt),
        saltHex: toHex(salt),
        tries: 1,
        ms: 0,
        creator,
      });
      return;
    }
    setState({ status: 'forging', tries: 0 });
    worker.current ??= new GrindWorker();
    grindSalt(creator, suffix, {
      worker: worker.current as unknown as GrindWorkerLike,
      signal: ctrl.signal,
      onProgress: (tries) => {
        if (!ctrl.signal.aborted) setState({ status: 'forging', tries });
      },
    })
      .then((r) => {
        if (ctrl.signal.aborted) return;
        setState({
          status: 'ready',
          ta: r.ta,
          saltHex: r.saltHex,
          tries: r.tries,
          ms: Math.round(performance.now() - started),
          creator,
        });
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      });
    return () => ctrl.abort();
  }, [creator, suffix, round]);

  const regrind = useCallback(() => setRound((n) => n + 1), []);
  // A result for another account is never offered (account switch mid-flight).
  const current =
    state.status === 'ready' && state.creator !== creator
      ? { status: 'forging' as const, tries: 0 }
      : state;
  return { state: current, regrind };
}
