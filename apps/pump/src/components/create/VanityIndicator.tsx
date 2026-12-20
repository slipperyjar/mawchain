/**
 * Vanity TA status (01 §2.3): `[ FORGING ADDRESS … ]` while the worker grinds, then the coin's
 * address ahead of the deploy with the suffix lit.
 */
import { BECH32 } from '@degen/config';
import { Button, MonoValue, StencilLabel, formatCount } from '@degen/ui';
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
    return <StencilLabel tone="faint">CONNECT A WALLET TO FORGE THE ADDRESS</StencilLabel>;
  }
  if (state.status === 'forging') {
    return (
      <span className="flex flex-wrap items-center gap-2" role="status" aria-live="polite">
        <StencilLabel tone="wait" dot>
          FORGING ADDRESS …
        </StencilLabel>
        {state.tries > 0 && <span className="mark">{formatCount(state.tries)} tries</span>}
      </span>
    );
  }
  if (state.status === 'error') {
    return (
      <span className="flex flex-wrap items-center gap-2" role="alert">
        <StencilLabel tone="wait">ADDRESS SEARCH FAILED</StencilLabel>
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
      <StencilLabel tone="chem">ADDRESS FORGED</StencilLabel>
      <MonoValue className="break-all text-13" title={ta}>
        <span className="text-bone-faint">{BECH32.prefix}1</span>
        <span className="text-bone-dim">{head}</span>
        <span className="text-chem">{ta.slice(cut)}</span>
      </MonoValue>
      <span className="mark">
        {formatCount(state.tries)} tries · {state.ms} ms
      </span>
    </span>
  );
}
