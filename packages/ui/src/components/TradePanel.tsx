import { DENOM } from '@degen/config';
import type { Amount as AmountT, Token } from '@degen/types';
import { Settings2, SlidersHorizontal } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { safeBigInt } from '../lib/decimal';
import {
  amountToInput,
  formatAmount,
  formatBps,
  parseAmountInput,
  sanitizeAmountTyping,
} from '../lib/format';
import { cleanText } from '../lib/sanitize';
import { Button, IconButton, Spinner } from './Button';
import { Checkbox } from './fields';
import { Popover } from './overlay';
import { SegmentedControl, Tabs } from './Tabs';

// ---------------------------------------------------------------------------------------------
// AmountInput

export interface AmountInputProps {
  label: string;
  /** display string as typed */
  value: string;
  onChange: (display: string) => void;
  decimals: number;
  symbol: string;
  /** balance in base units; enables «Balance» and MAX */
  balance?: AmountT | null;
  /** base units MAX fills in (e.g. balance minus fee reserve); default: balance */
  max?: AmountT | null;
  error?: ReactNode;
  disabled?: boolean;
  autoFocus?: boolean;
}

/** Numeric amount field: dot/comma tolerant, never more fraction digits than `decimals`. */
export function AmountInput({
  label,
  value,
  onChange,
  decimals,
  symbol,
  balance,
  max,
  error,
  disabled,
  autoFocus,
}: AmountInputProps) {
  const id = useId().replace(/:/g, '');
  const maxUnits = max ?? balance ?? null;
  return (
    <div className={cn('dg-amountin', error ? 'dg-amountin--error' : undefined)}>
      <div className="dg-field__top">
        <label htmlFor={`${id}-in`} className="dg-field__label">
          {label}
        </label>
        {balance !== undefined && balance !== null && (
          <span className="dg-field__aside">
            Balance <span className="dg-mono">{formatAmount(balance, decimals)}</span>
          </span>
        )}
      </div>
      <div className="dg-input dg-input--mono dg-amountin__box">
        <input
          id={`${id}-in`}
          className="dg-input__control dg-amountin__control"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          placeholder="0.0"
          value={value}
          disabled={disabled}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          onChange={(e) => onChange(sanitizeAmountTyping(e.target.value, decimals))}
        />
        <span className="dg-input__affix dg-amountin__unit">{symbol}</span>
        {maxUnits !== null && (
          <button
            type="button"
            className="dg-amountin__max"
            disabled={disabled || safeBigInt(maxUnits) <= 0n}
            onClick={() => onChange(amountToInput(maxUnits, decimals))}
          >
            MAX
          </button>
        )}
      </div>
      {error && (
        <p id={`${id}-err`} className="dg-field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// TradePanel

export type TradeSide = 'buy' | 'sell';

export interface TradeQuote {
  /** base units of the input asset */
  amountIn: AmountT;
  /** base units of the output asset */
  expectedOut: AmountT;
  /** base units after slippage — the chain enforces it */
  minOut: AmountT;
  priceImpactBps: number;
  /** total fees in udegen */
  fees: AmountT;
  venue: 'curve' | 'amm';
}

export interface TradeQuoteRequest {
  side: TradeSide;
  amountIn: AmountT;
  slippageBps: number;
  signal: AbortSignal;
}

export interface TradeSubmitRequest {
  side: TradeSide;
  amountIn: AmountT;
  minOut: AmountT;
  slippageBps: number;
  quote: TradeQuote;
}

export interface TradePresets {
  /** buy presets in display DEGEN, e.g. ["10", "50", "100", "500"] */
  buy: string[];
  /** sell presets in percent of the token balance, e.g. ["25", "50", "100"] */
  sell: string[];
}

export const DEFAULT_PRESETS: TradePresets = {
  buy: ['10', '50', '100', '500'],
  sell: ['25', '50', '75', '100'],
};
export const SLIPPAGE_OPTIONS = [50, 100, 200, 500] as const;
/** Above this price impact the user must confirm explicitly (P07 §3). */
export const HIGH_IMPACT_BPS = 500;

export interface TradePanelProps {
  token: Pick<Token, 'symbol' | 'decimals' | 'denom' | 'status'>;
  /** wallet connected */
  connected: boolean;
  onConnect: () => void;
  /** balances in base units (null = unknown/loading) */
  balances: { quote: AmountT | null; token: AmountT | null };
  /** quote logic comes from the app (SDK): the panel only passes the intent */
  onQuote: (req: TradeQuoteRequest) => Promise<TradeQuote>;
  onSubmit: (req: TradeSubmitRequest) => Promise<void>;
  slippageBps: number;
  onSlippageChange: (bps: number) => void;
  presets?: TradePresets;
  /** makes presets editable */
  onPresetsChange?: (p: TradePresets) => void;
  /** curve-only venue (Pump): graduated tokens show «Trade on Swap» */
  curveOnly?: boolean;
  /** where «Trade on Swap» leads */
  swapHref?: string;
  defaultSide?: TradeSide;
  /** udegen kept for gas when MAX on buy (default 0.05 DEGEN) */
  feeReserve?: AmountT;
  /** blocks trading with a reason (e.g. module paused) */
  disabledReason?: string | null;
  className?: string;
}

const QUOTE_DEBOUNCE_MS = 250;

type QuoteState =
  | { s: 'idle' }
  | { s: 'loading' }
  | { s: 'ready'; q: TradeQuote; key: string }
  | { s: 'error'; message: string };

/** Buy/Sell panel shared by Pump, Terminal and Swap. All money math stays in BigInt. */
export function TradePanel({
  token,
  connected,
  onConnect,
  balances,
  onQuote,
  onSubmit,
  slippageBps,
  onSlippageChange,
  presets: presetsProp,
  onPresetsChange,
  curveOnly = false,
  swapHref,
  defaultSide = 'buy',
  feeReserve = '50000',
  disabledReason = null,
  className,
}: TradePanelProps) {
  const [side, setSide] = useState<TradeSide>(defaultSide);
  const [input, setInput] = useState('');
  const [quote, setQuote] = useState<QuoteState>({ s: 'idle' });
  const [impactOk, setImpactOk] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [retry, setRetry] = useState(0);
  const presets = presetsProp ?? DEFAULT_PRESETS;
  const symbol = cleanText(token.symbol, 12) || 'TOKEN';

  const inDecimals = side === 'buy' ? DENOM.exponent : token.decimals;
  const outDecimals = side === 'buy' ? token.decimals : DENOM.exponent;
  const inSymbol = side === 'buy' ? DENOM.display : symbol;
  const outSymbol = side === 'buy' ? symbol : DENOM.display;
  const balance = side === 'buy' ? balances.quote : balances.token;
  const amountIn = parseAmountInput(input, inDecimals);
  const maxIn = useMemo(() => {
    if (balance === null) return null;
    const b = safeBigInt(balance);
    if (side === 'sell') return b.toString();
    const m = b - safeBigInt(feeReserve);
    return (m > 0n ? m : 0n).toString();
  }, [balance, side, feeReserve]);
  const insufficient = amountIn !== null && balance !== null && amountIn > safeBigInt(balance);
  const graduated = curveOnly && token.status !== 'curve';

  // Debounced, abortable quote; stale answers are dropped.
  const quoteKey = `${side}|${amountIn ?? ''}|${slippageBps}|${retry}`;
  useEffect(() => {
    setImpactOk(false);
    if (graduated || amountIn === null || amountIn === 0n) {
      setQuote({ s: 'idle' });
      return;
    }
    const ctrl = new AbortController();
    setQuote({ s: 'loading' });
    const t = setTimeout(() => {
      onQuote({ side, amountIn: amountIn.toString(), slippageBps, signal: ctrl.signal })
        .then((q) => {
          if (!ctrl.signal.aborted) setQuote({ s: 'ready', q, key: quoteKey });
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          setQuote({ s: 'error', message: err instanceof Error ? err.message : 'Quote failed' });
        });
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
    // onQuote identity is the app's concern; re-quote on intent changes only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, graduated]);

  const ready = quote.s === 'ready' && quote.key === quoteKey ? quote.q : null;
  const highImpact = ready !== null && ready.priceImpactBps > HIGH_IMPACT_BPS;

  const applyPreset = (p: string) => {
    if (side === 'buy') {
      setInput(sanitizeAmountTyping(p, DENOM.exponent));
      return;
    }
    if (balances.token === null) return;
    const pct = BigInt(Math.max(0, Math.min(100, Math.trunc(Number(p)))));
    const units = (safeBigInt(balances.token) * pct) / 100n; // floor: never more than held
    setInput(amountToInput(units, token.decimals));
  };

  const submit = async () => {
    if (!ready || amountIn === null) return;
    setSubmitting(true);
    try {
      await onSubmit({
        side,
        amountIn: amountIn.toString(),
        minOut: ready.minOut,
        slippageBps,
        quote: ready,
      });
      setInput('');
    } finally {
      setSubmitting(false);
    }
  };

  // Button state machine (P07 §3).
  let cta: ReactNode;
  if (graduated) {
    cta = (
      <a className="dg-btn dg-btn--primary dg-btn--filled dg-btn--lg dg-btn--block" href={swapHref}>
        <span className="dg-btn__content">
          <span className="dg-btn__label">Trade on Swap</span>
        </span>
      </a>
    );
  } else if (!connected) {
    cta = (
      <Button variant="primary" size="lg" block onClick={onConnect}>
        Connect wallet
      </Button>
    );
  } else if (disabledReason) {
    cta = (
      <Button size="lg" block disabled>
        {disabledReason}
      </Button>
    );
  } else if (amountIn === null || amountIn === 0n) {
    cta = (
      <Button size="lg" block disabled>
        Enter amount
      </Button>
    );
  } else if (insufficient) {
    cta = (
      <Button size="lg" block disabled>
        Not enough {inSymbol}
      </Button>
    );
  } else if (quote.s === 'loading' || (quote.s === 'ready' && !ready)) {
    cta = (
      <Button size="lg" block disabled icon={<Spinner />}>
        Fetching quote…
      </Button>
    );
  } else if (quote.s === 'error') {
    cta = (
      <Button size="lg" block variant="secondary" onClick={() => setRetry((n) => n + 1)}>
        Retry quote
      </Button>
    );
  } else if (highImpact && !impactOk) {
    cta = (
      <Button size="lg" block disabled>
        Confirm price impact
      </Button>
    );
  } else {
    cta = (
      <Button variant={side} size="lg" block loading={submitting} onClick={submit}>
        {side === 'buy' ? `Buy ${symbol}` : `Sell ${symbol}`}
      </Button>
    );
  }

  return (
    <div className={cn('dg-trade', className)}>
      <div className="dg-trade__top">
        <Tabs
          label="Trade side"
          fill
          variant="boxed"
          value={side}
          onChange={(s) => {
            setSide(s);
            setInput('');
          }}
          items={[
            { id: 'buy', label: 'Buy', tone: 'up' },
            { id: 'sell', label: 'Sell', tone: 'down' },
          ]}
        />
        <SlippageControl value={slippageBps} onChange={onSlippageChange} />
      </div>

      {graduated ? (
        <p className="dg-trade__note">Coin graduated. Trading moved to the Swap pool.</p>
      ) : (
        <>
          <AmountInput
            label={side === 'buy' ? 'You pay' : 'You sell'}
            value={input}
            onChange={setInput}
            decimals={inDecimals}
            symbol={inSymbol}
            balance={connected ? balance : null}
            max={connected ? maxIn : null}
            error={insufficient ? `Not enough ${inSymbol}` : undefined}
            disabled={Boolean(disabledReason)}
          />
          <PresetRow
            side={side}
            presets={presets}
            onPick={applyPreset}
            onChange={onPresetsChange}
            unit={side === 'buy' ? DENOM.display : '%'}
          />
          <dl className="dg-kv dg-trade__preview" aria-live="polite">
            <div className="dg-kv__row">
              <dt>Expected</dt>
              <dd className="dg-mono">
                {ready ? `${formatAmount(ready.expectedOut, outDecimals)} ${outSymbol}` : '—'}
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Min received</dt>
              <dd className="dg-mono">
                {ready ? `${formatAmount(ready.minOut, outDecimals)} ${outSymbol}` : '—'}
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Price impact</dt>
              <dd
                className={cn(
                  'dg-mono',
                  ready && ready.priceImpactBps > HIGH_IMPACT_BPS && 'dg-tone--down',
                  ready &&
                    ready.priceImpactBps > 200 &&
                    ready.priceImpactBps <= HIGH_IMPACT_BPS &&
                    'dg-tone--wait',
                )}
              >
                {ready ? formatBps(ready.priceImpactBps, 2) : '—'}
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Fees</dt>
              <dd className="dg-mono">
                {ready ? `${formatAmount(ready.fees, DENOM.exponent)} ${DENOM.display}` : '—'}
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Venue</dt>
              <dd className="dg-mono">
                {ready ? (ready.venue === 'curve' ? 'Curve' : 'Pool') : '—'}
              </dd>
            </div>
          </dl>
          {quote.s === 'error' && (
            <p className="dg-field__error" role="alert">
              {quote.message}
            </p>
          )}
          {highImpact && (
            <div className="dg-trade__impact" role="alert">
              <p>
                Price impact {formatBps(ready.priceImpactBps, 2)}. You get much less than the market
                price.
              </p>
              <Checkbox
                checked={impactOk}
                onChange={setImpactOk}
                label="I accept the price impact"
              />
            </div>
          )}
        </>
      )}
      {cta}
    </div>
  );
}

function SlippageControl({ value, onChange }: { value: number; onChange: (bps: number) => void }) {
  const [custom, setCustom] = useState('');
  const preset = (SLIPPAGE_OPTIONS as readonly number[]).includes(value);
  return (
    <Popover
      label="Slippage"
      side="bottom-end"
      trigger={
        <button
          type="button"
          className="dg-trade__slip"
          aria-label={`Slippage ${formatBps(value, 2)}`}
        >
          <SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden />
          <span className="dg-mono">{formatBps(value, 2)}</span>
        </button>
      }
    >
      <div className="dg-slip">
        <span className="dg-mark">[ MAX SLIPPAGE ]</span>
        <SegmentedControl
          label="Slippage presets"
          size="sm"
          value={preset ? String(value) : ''}
          onChange={(v) => onChange(Number(v))}
          options={SLIPPAGE_OPTIONS.map((b) => ({ value: String(b), label: formatBps(b, 1) }))}
        />
        <label className="dg-slip__custom">
          <span>Custom %</span>
          <input
            className="dg-input__control dg-mono"
            inputMode="decimal"
            placeholder={preset ? '' : formatBps(value, 2).replace('%', '')}
            value={custom}
            onChange={(e) => {
              const v = sanitizeAmountTyping(e.target.value, 2);
              setCustom(v);
              const bps = parseAmountInput(v, 2);
              if (bps !== null && bps > 0n && bps <= 5000n) onChange(Number(bps));
            }}
          />
        </label>
        {value > HIGH_IMPACT_BPS && (
          <p className="dg-tone--wait dg-slip__warn">
            High slippage: the trade can fill much worse.
          </p>
        )}
      </div>
    </Popover>
  );
}

function PresetRow({
  side,
  presets,
  onPick,
  onChange,
  unit,
}: {
  side: TradeSide;
  presets: TradePresets;
  onPick: (p: string) => void;
  onChange?: (p: TradePresets) => void;
  unit: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string[]>(presets[side]);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(presets[side]), [presets, side]);
  useEffect(() => {
    if (editing) first.current?.focus();
  }, [editing]);
  if (editing && onChange) {
    return (
      <form
        className="dg-presets dg-presets--edit"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = draft
            .map((d) => sanitizeAmountTyping(d, side === 'buy' ? DENOM.exponent : 0))
            .filter((d) => d !== '' && d !== '0');
          onChange({ ...presets, [side]: clean.length ? clean : presets[side] });
          setEditing(false);
        }}
      >
        {draft.map((d, i) => (
          <input
            key={i}
            ref={i === 0 ? first : undefined}
            className="dg-presets__input dg-mono"
            inputMode="decimal"
            aria-label={`Preset ${i + 1} (${unit})`}
            value={d}
            onChange={(e) => setDraft(draft.map((x, j) => (j === i ? e.target.value : x)))}
          />
        ))}
        <Button type="submit" size="sm" variant="secondary">
          Save
        </Button>
      </form>
    );
  }
  return (
    <div className="dg-presets">
      {presets[side].map((p) => (
        <button
          key={p}
          type="button"
          className="dg-presets__chip dg-mono"
          aria-label={unit === '%' ? undefined : `${p} ${unit}`}
          onClick={() => onPick(p)}
        >
          {p}
          {unit === '%' ? '%' : ''}
        </button>
      ))}
      {onChange && (
        <IconButton label="Edit presets" size="sm" onClick={() => setEditing(true)}>
          <Settings2 size={14} strokeWidth={1.5} />
        </IconButton>
      )}
    </div>
  );
}
