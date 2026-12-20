/**
 * One side of the swap card: label, balance, token button, amount (typed on the editable side,
 * computed on the other) and MAX on the input side.
 */
import { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { amountToInput, formatAmount, sanitizeAmountTyping } from '@degen/ui';
import { displaySymbol, type SwapToken } from '../lib/tokens.ts';
import { TokenChip } from './TokenChip.tsx';

export interface SwapFieldProps {
  label: string;
  token: SwapToken | null;
  tokenLoading?: boolean;
  /** display value: typed (editable) or computed (read-only) */
  value: string;
  editable: boolean;
  onChange?: (v: string) => void;
  onPickToken: () => void;
  balance: bigint | null;
  /** base units MAX fills in; omitted on the output side */
  max?: bigint | null;
  onMax?: (display: string) => void;
  error?: string | null;
  /** while a tx is in flight: the amount and the token button are locked */
  disabled?: boolean;
  testId: string;
}

export function SwapField({
  label,
  token,
  tokenLoading,
  value,
  editable,
  onChange,
  onPickToken,
  balance,
  max,
  onMax,
  error,
  disabled = false,
  testId,
}: SwapFieldProps) {
  const id = useId().replace(/:/g, '');
  const decimals = token?.decimals ?? 0;
  return (
    <div
      className={editable ? 'swap-field' : 'swap-field swap-field--readonly'}
      data-testid={testId}
    >
      <div className="dg-field__top">
        <label htmlFor={`${id}-amt`} className="dg-field__label">
          {label}
        </label>
        {balance !== null && token && (
          <span className="dg-field__aside">
            Balance{' '}
            <span className="dg-mono" data-testid={`${testId}-balance`}>
              {formatAmount(balance, decimals)}
            </span>
            {max !== undefined && max !== null && onMax && (
              <button
                type="button"
                className="swap-field__max"
                disabled={disabled || max <= 0n}
                onClick={() => onMax(amountToInput(max, decimals))}
              >
                MAX
              </button>
            )}
          </span>
        )}
      </div>
      <div className="swap-field__row">
        <button
          type="button"
          className={token ? 'swap-tokenbtn' : 'swap-tokenbtn swap-tokenbtn--empty'}
          onClick={onPickToken}
          disabled={disabled}
          aria-label={
            token ? `${label}: ${displaySymbol(token)}, change token` : `${label}: select token`
          }
          data-testid={`${testId}-token`}
        >
          {token ? (
            <TokenChip token={token} size="sm" badges={false} />
          ) : (
            <span>{tokenLoading ? 'Loading…' : 'Select token'}</span>
          )}
          <ChevronDown size={14} strokeWidth={1.5} aria-hidden />
        </button>
        <input
          id={`${id}-amt`}
          className="swap-field__amount"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          placeholder="0.0"
          value={value}
          readOnly={!editable}
          disabled={disabled}
          tabIndex={editable ? 0 : -1}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          data-testid={`${testId}-amount`}
          onChange={(e) => onChange?.(sanitizeAmountTyping(e.target.value, decimals))}
        />
      </div>
      {error && (
        <p id={`${id}-err`} className="dg-field__error m-0" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
