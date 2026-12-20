/**
 * The Swap card (P10 §1, §3, §5): from / to with token pickers, flip, balance and MAX, route
 * preview, settings, warnings (spoofing, hidden, impact) and the CTA from the button state machine.
 */
import { useState } from 'react';
import { ArrowDownUp } from 'lucide-react';
import { DENOM } from '@degen/config';
import { Button, Checkbox, NotchedCard, Spinner, amountToInput, formatBps } from '@degen/ui';
import { useSpoofCheck } from '../hooks/useSpoofCheck.ts';
import { useSwapController } from '../hooks/useSwapController.ts';
import { IMPACT_CONFIRM_BPS } from '../lib/impact.ts';
import { displaySymbol } from '../lib/tokens.ts';
import { openConnect } from '../shell/connect.ts';
import { QuotePreview } from './QuotePreview.tsx';
import { SwapField } from './SwapField.tsx';
import { SwapSettings } from './SwapSettings.tsx';
import { TokenPicker } from './TokenPicker.tsx';

export interface SwapCardProps {
  denomIn: string | null;
  denomOut: string | null;
  typed: string;
  setTyped: (v: string) => void;
  onSelect: (side: 'in' | 'out', denom: string) => void;
  onFlip: () => void;
}

export function SwapCard({ denomIn, denomOut, typed, setTyped, onSelect, onFlip }: SwapCardProps) {
  const c = useSwapController({ denomIn, denomOut, typed, setTyped });
  const [picker, setPicker] = useState<'in' | 'out' | null>(null);
  const spoofIn = useSpoofCheck(c.tokenIn.token);
  const spoofOut = useSpoofCheck(c.tokenOut.token);

  const exactIn = c.mode === 'exactIn';
  const computed = c.quote && c.quoteCurrent ? c.quote : null;
  const inValue = exactIn
    ? typed
    : computed
      ? amountToInput(computed.amountIn, c.tokenIn.token?.decimals ?? 0)
      : '';
  const outValue = exactIn
    ? computed
      ? amountToInput(computed.expectedOut, c.tokenOut.token?.decimals ?? 0)
      : ''
    : typed;
  const insufficient = c.button.kind === 'no-balance';
  const highImpact = !!computed && computed.priceImpactBps > IMPACT_CONFIRM_BPS;
  const onCurveElsewhere =
    c.quotePhase.phase === 'error' && c.quotePhase.code === 'ON_CURVE' && denomIn !== DENOM.base;

  const act = () => {
    switch (c.button.kind) {
      case 'connect':
        openConnect();
        return;
      case 'swap':
        void c.submit();
        return;
      case 'review':
        c.review();
        return;
      case 'retry':
        c.retry();
        return;
      default:
        return;
    }
  };

  return (
    <NotchedCard
      strong
      title="Swap"
      marking="UNIT-02"
      actions={<SwapSettings />}
      className="w-full"
      data-testid="swap-card"
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <SwapField
          label={exactIn ? 'You pay' : 'You pay (estimated)'}
          token={c.tokenIn.token}
          tokenLoading={c.tokenIn.isLoading}
          value={inValue}
          editable={exactIn}
          onChange={setTyped}
          onPickToken={() => setPicker('in')}
          balance={c.balanceIn}
          max={exactIn ? c.maxIn : undefined}
          onMax={setTyped}
          error={insufficient ? c.button.label : null}
          testId="swap-in"
        />
        <div className="swap-flip">
          <button type="button" onClick={onFlip} aria-label="Flip tokens" data-testid="swap-flip">
            <ArrowDownUp size={18} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
        <SwapField
          label={exactIn ? 'You receive (estimated)' : 'You receive'}
          token={c.tokenOut.token}
          tokenLoading={c.tokenOut.isLoading}
          value={outValue}
          editable={!exactIn}
          onChange={setTyped}
          onPickToken={() => setPicker('out')}
          balance={c.balanceOut}
          testId="swap-out"
        />

        {(c.tokenIn.notFound || c.tokenOut.notFound) && (
          <p className="swap-warn swap-warn--down" role="alert">
            Token not found on this network. Check the link or pick another token.
          </p>
        )}
        {[c.tokenIn.token, c.tokenOut.token].map(
          (t) =>
            t?.hidden && (
              <p key={`hidden-${t.denom}`} className="swap-warn" role="alert">
                {displaySymbol(t)} is hidden by moderators. Check the address before you trade.
              </p>
            ),
        )}
        {[spoofIn, spoofOut].map(
          (w, i) =>
            w && (
              <p
                key={`spoof-${i}`}
                className="swap-warn swap-warn--down"
                role="alert"
                data-testid="spoof-warning"
              >
                {w}
              </p>
            ),
        )}

        <QuotePreview
          quote={c.quote}
          tokenIn={c.tokenIn.token}
          tokenOut={c.tokenOut.token}
          gasFee={c.gasFee}
          loading={c.quotePhase.phase === 'loading'}
          error={c.quotePhase.phase === 'error' && c.button.kind === 'retry' ? c.quoteError : null}
        />

        {onCurveElsewhere && (
          <div className="swap-warn grid gap-2">
            <span>
              This coin is still on its bonding curve: it trades against {DENOM.display} only.
            </span>
            <Button size="sm" variant="secondary" onClick={() => onSelect('in', DENOM.base)}>
              Pay with {DENOM.display}
            </Button>
          </div>
        )}

        {highImpact && computed && (
          <div className="dg-trade__impact" role="alert" data-testid="impact-confirm">
            <p>
              Price impact {formatBps(computed.priceImpactBps, 2)}. You get much less than the
              market price.
            </p>
            <Checkbox
              checked={c.impactConfirmed}
              onChange={c.setImpactConfirmed}
              label="I accept the price impact"
            />
          </div>
        )}

        <Button
          variant={c.button.variant}
          size="lg"
          block
          disabled={c.button.disabled}
          icon={c.button.kind === 'busy' || c.button.kind === 'quoting' ? <Spinner /> : undefined}
          onClick={act}
          data-testid="swap-cta"
          data-state={c.button.kind}
        >
          {c.button.label}
        </Button>
        <p className="m-0 text-center text-12 text-bone-faint">
          Slippage {formatBps(c.slippageBps, 2)} · {exactIn ? 'exact in' : 'exact out'} · testnet
          tokens have no value
        </p>
      </div>

      <TokenPicker
        open={picker !== null}
        onClose={() => setPicker(null)}
        selected={picker === 'in' ? denomIn : denomOut}
        other={picker === 'in' ? denomOut : denomIn}
        onSelect={(d) => {
          if (picker) onSelect(picker, d);
          setPicker(null);
        }}
      />
    </NotchedCard>
  );
}
