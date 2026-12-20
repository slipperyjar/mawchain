/**
 * Vanity TA status (01 §2.3): "Finding the address…" while the worker grinds, then the coin's
 * address ahead of the deploy with the suffix lit.
 */
import { BECH32 } from '@degen/config';
import { Button, LiveDot, MonoValue, formatCount } from '@degen/ui';
import { RefreshCw } from 'lucide-react';
import type { VanityState } from '../../hooks/useVanityTA';

export function VanityIndicator({
  state,
  suffix,
  onRegrind,
}: {
  state: VanityState;
  suffix: string;
  onRegrind: () => void;
}) {
  if (state.status === 'idle') {
    return (
      <p className="m-0 text-14 text-bone-dim">
        Connect a wallet and the coin&apos;s address is found ahead of time.
      </p>
    );
  }
  if (state.status === 'forging') {
    return (
      <span className="flex flex-wrap items-center gap-2" role="status" aria-live="polite">
        <span className="flex items-center gap-2 text-14 font-medium text-bone">
          <LiveDot status="reconnecting" size="sm" />
          Finding the address…
        </span>
        {state.tries > 0 && (
          <span className="font-mono text-12 text-bone-faint">
            {formatCount(state.tries)} tries
          </span>
        )}
      </span>
    );
  }
  if (state.status === 'error') {
    return (
      <span className="flex flex-wrap items-center gap-2" role="alert">
        <span className="text-14 font-medium text-wait">Address search failed</span>
        <Button
          size="sm"
          variant="ghost"
          icon={<RefreshCw size={14} strokeWidth={1.5} />}
          onClick={onRegrind}
        >
          Retry
        </Button>
      </span>
    );
  }
  const ta = state.ta;
  const cut = suffix && ta.endsWith(suffix) ? ta.length - suffix.length : ta.length;
  const head = ta.slice(BECH32.prefix.length + 1, cut);
  return (
    <span className="grid gap-1" role="status">
      <span className="text-14 font-medium text-bone">Address ready</span>
      <MonoValue className="break-all text-13" title={ta}>
        <span className="text-bone-faint">{BECH32.prefix}1</span>
        <span className="text-bone-dim">{head}</span>
        <span className="font-semibold text-bone underline decoration-2 underline-offset-4">
          {ta.slice(cut)}
        </span>
      </MonoValue>
      <span className="font-mono text-12 text-bone-faint">
        {formatCount(state.tries)} tries · {state.ms} ms
      </span>
    </span>
  );
}
