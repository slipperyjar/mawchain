/**
 * Router preview of a typed amount (P13 §3: venue, out, impact) from the warm source, debounced.
 * Presets skip it: they send at once.
 */
import { useEffect, useState } from 'react';
import { DENOM } from '@degen/config';
import { denomFromTA, type Quote } from '@degen/sdk';
import type { Address, TokenAddress } from '@degen/types';
import { errorLine } from '../../lib/errors';
import { useSettings } from '../../state/settings';
import { useTerminal } from '../../terminal/context';

const DEBOUNCE_MS = 200;

export type PreviewState =
  { s: 'idle' } | { s: 'loading' } | { s: 'ready'; q: Quote } | { s: 'error'; message: string };

export function usePreview(
  ta: TokenAddress,
  side: 'buy' | 'sell',
  amount: bigint | null,
  sender: Address | null,
): PreviewState {
  const { router, source } = useTerminal();
  const t = useSettings((s) => s.terminal);
  const [state, setState] = useState<PreviewState>({ s: 'idle' });
  const key = `${ta}|${side}|${amount ?? ''}|${sender ?? ''}|${t.slippageBps}|${t.slippagePoolBps}`;
  useEffect(() => {
    if (amount === null || amount <= 0n) {
      setState({ s: 'idle' });
      return;
    }
    let live = true;
    setState({ s: 'loading' });
    const id = setTimeout(() => {
      const denom = denomFromTA(ta);
      void source
        .warm(ta)
        .then(() =>
          router.quote({
            denomIn: side === 'buy' ? DENOM.base : denom,
            denomOut: side === 'buy' ? denom : DENOM.base,
            amount,
            side: 'exactIn',
            slippageBps: source.venueOf(ta) === 'amm' ? t.slippagePoolBps : t.slippageBps,
            sender: sender ?? undefined,
          }),
        )
        .then((q) => live && setState({ s: 'ready', q }))
        .catch((e: unknown) => live && setState({ s: 'error', message: errorLine(e) }));
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(id);
    };
    // the key carries every input
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, router, source]);
  return state;
}

/** udegen fees of a quote. */
export function quoteFees(q: Quote): bigint {
  return q.fees.filter((f) => f.denom === DENOM.base).reduce((a, f) => a + BigInt(f.amount), 0n);
}
