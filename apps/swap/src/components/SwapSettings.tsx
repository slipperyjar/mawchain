/**
 * Swap settings popover (P10 §3): slippage 0.5 / 1 / 3 % or custom (warning above 5 %), and the
 * exact-in / exact-out mode. Saved in localStorage by the settings store.
 */
import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import {
  Popover,
  SegmentedControl,
  formatBps,
  parseAmountInput,
  sanitizeAmountTyping,
} from '@degen/ui';
import {
  HIGH_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  SLIPPAGE_PRESETS,
  useSwapSettings,
  type SwapMode,
} from '../lib/settings.ts';

/** `showMode: false` for the pool forms, where only the slippage applies. */
export function SwapSettings({ showMode = true }: { showMode?: boolean }) {
  const { slippageBps, mode, setSlippageBps, setMode } = useSwapSettings();
  const [custom, setCustom] = useState('');
  const preset = (SLIPPAGE_PRESETS as readonly number[]).includes(slippageBps);
  return (
    <Popover
      label={showMode ? 'Swap settings' : 'Slippage settings'}
      side="bottom-end"
      trigger={
        <button
          type="button"
          className="dg-trade__slip min-h-[36px]"
          aria-label={`Settings, slippage ${formatBps(slippageBps, 2)}`}
        >
          <SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden />
          <span className="dg-mono">{formatBps(slippageBps, 2)}</span>
        </button>
      }
    >
      <div className="dg-slip">
        <span className="dg-mark">[ MAX SLIPPAGE ]</span>
        <SegmentedControl
          label="Slippage presets"
          size="sm"
          value={preset ? String(slippageBps) : ''}
          onChange={(v) => {
            setCustom('');
            setSlippageBps(Number(v));
          }}
          options={SLIPPAGE_PRESETS.map((b) => ({ value: String(b), label: formatBps(b, 1) }))}
        />
        <label className="dg-slip__custom">
          <span>Custom %</span>
          <input
            className="dg-input__control dg-mono"
            inputMode="decimal"
            aria-label="Custom slippage, percent"
            placeholder={preset ? '' : formatBps(slippageBps, 2).replace('%', '')}
            value={custom}
            onChange={(e) => {
              const v = sanitizeAmountTyping(e.target.value, 2);
              setCustom(v);
              const bps = parseAmountInput(v, 2);
              if (bps !== null && bps > 0n && bps <= BigInt(MAX_SLIPPAGE_BPS))
                setSlippageBps(Number(bps));
            }}
          />
        </label>
        {slippageBps > HIGH_SLIPPAGE_BPS && (
          <p className="dg-tone--wait dg-slip__warn" role="alert">
            Slippage above 5 %: the trade can fill much worse than quoted.
          </p>
        )}
        {showMode && (
          <>
            <span className="dg-mark">[ MODE ]</span>
            <SegmentedControl<SwapMode>
              label="Quote mode"
              size="sm"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'exactIn', label: 'Exact in' },
                { value: 'exactOut', label: 'Exact out' },
              ]}
            />
            <p className="m-0 text-12 text-bone-faint">
              {mode === 'exactIn'
                ? 'You set what you pay; the output may be lower by the slippage.'
                : 'You set what you receive; the input may be higher by the slippage.'}
            </p>
          </>
        )}
      </div>
    </Popover>
  );
}
