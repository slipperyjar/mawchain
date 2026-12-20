import { ChevronDown, Check } from 'lucide-react';
import {
  forwardRef,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '../lib/cn';

interface FieldChrome {
  label?: ReactNode;
  /** helper text under the control */
  hint?: ReactNode;
  /** error text; marks the control aria-invalid */
  error?: ReactNode;
  /** hide the label visually (still announced) */
  hideLabel?: boolean;
}

function useFieldIds(id: string | undefined, hint: unknown, error: unknown) {
  const auto = useId();
  const controlId = id ?? `f${auto.replace(/:/g, '')}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-err` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return { controlId, hintId, errorId, describedBy };
}

function FieldFrame({
  controlId,
  label,
  hideLabel,
  hint,
  hintId,
  error,
  errorId,
  className,
  children,
  aside,
}: FieldChrome & {
  controlId: string;
  hintId?: string;
  errorId?: string;
  className?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className={cn('dg-field', error ? 'dg-field--error' : undefined, className)}>
      {(label || aside) && (
        <div className="dg-field__top">
          {label && (
            <label htmlFor={controlId} className={cn('dg-field__label', hideLabel && 'dg-sr-only')}>
              {label}
            </label>
          )}
          {aside && <span className="dg-field__aside">{aside}</span>}
        </div>
      )}
      {children}
      {error ? (
        <p id={errorId} className="dg-field__error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="dg-field__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'>, FieldChrome {
  /** content inside the box before the value (icon, unit) */
  prefix?: ReactNode;
  /** content inside the box after the value (unit, MAX button) */
  suffix?: ReactNode;
  /** Chivo Mono with tabular numbers (amounts, addresses) */
  mono?: boolean;
  /** right side of the label row (e.g. balance) */
  aside?: ReactNode;
  wrapperClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    hint,
    error,
    hideLabel,
    prefix,
    suffix,
    mono,
    aside,
    id,
    className,
    wrapperClassName,
    ...rest
  },
  ref,
) {
  const ids = useFieldIds(id, hint, error);
  return (
    <FieldFrame
      controlId={ids.controlId}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      hintId={ids.hintId}
      error={error}
      errorId={ids.errorId}
      aside={aside}
      className={wrapperClassName}
    >
      <div
        className={cn('dg-input', mono && 'dg-input--mono', rest.disabled && 'dg-input--disabled')}
      >
        {prefix && <span className="dg-input__affix">{prefix}</span>}
        <input
          ref={ref}
          id={ids.controlId}
          className={cn('dg-input__control', className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          {...rest}
        />
        {suffix && <span className="dg-input__affix">{suffix}</span>}
      </div>
    </FieldFrame>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, FieldChrome {
  /** live counter against maxLength */
  showCount?: boolean;
  wrapperClassName?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  {
    label,
    hint,
    error,
    hideLabel,
    id,
    className,
    wrapperClassName,
    showCount,
    maxLength,
    value,
    ...rest
  },
  ref,
) {
  const ids = useFieldIds(id, hint, error);
  const count = typeof value === 'string' ? [...value].length : null;
  return (
    <FieldFrame
      controlId={ids.controlId}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      hintId={ids.hintId}
      error={error}
      errorId={ids.errorId}
      className={wrapperClassName}
      aside={
        showCount && maxLength && count !== null ? (
          <span className="dg-mono">
            {count}/{maxLength}
          </span>
        ) : undefined
      }
    >
      <textarea
        ref={ref}
        id={ids.controlId}
        className={cn('dg-textarea', className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        maxLength={maxLength}
        value={value}
        {...rest}
      />
    </FieldFrame>
  );
});

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'>, FieldChrome {
  options: SelectOption[];
  /** first, unselectable line */
  placeholder?: string;
  wrapperClassName?: string;
}

/** Native select (best on mobile in-app browsers), styled to the kit. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hint, error, hideLabel, options, placeholder, id, className, wrapperClassName, ...rest },
  ref,
) {
  const ids = useFieldIds(id, hint, error);
  return (
    <FieldFrame
      controlId={ids.controlId}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      hintId={ids.hintId}
      error={error}
      errorId={ids.errorId}
      className={wrapperClassName}
    >
      <div className="dg-select">
        <select
          ref={ref}
          id={ids.controlId}
          className={cn('dg-select__control', className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          {...rest}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown className="dg-select__chevron" size={16} strokeWidth={1.5} aria-hidden />
      </div>
    </FieldFrame>
  );
});

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  /** visually hide the label */
  hideLabel?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function Switch({
  checked,
  onChange,
  label,
  hideLabel,
  disabled,
  id,
  className,
}: SwitchProps) {
  const auto = useId();
  const labelId = `${id ?? auto.replace(/:/g, '')}-label`;
  return (
    <span className={cn('dg-switch-row', className)}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        disabled={disabled}
        className={cn('dg-switch', checked && 'dg-switch--on')}
        onClick={() => onChange(!checked)}
      >
        <span className="dg-switch__thumb" />
      </button>
      <span id={labelId} className={cn('dg-switch__label', hideLabel && 'dg-sr-only')}>
        {label}
      </span>
    </span>
  );
}

export interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'onChange'
> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
}

export function Checkbox({
  checked,
  onChange,
  label,
  className,
  id,
  disabled,
  ...rest
}: CheckboxProps) {
  const auto = useId();
  const cid = id ?? `c${auto.replace(/:/g, '')}`;
  return (
    <label htmlFor={cid} className={cn('dg-check', disabled && 'dg-check--disabled', className)}>
      <input
        id={cid}
        type="checkbox"
        className="dg-check__input"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        {...rest}
      />
      <span className="dg-check__box" aria-hidden>
        {checked && <Check size={12} strokeWidth={2.5} />}
      </span>
      <span className="dg-check__label">{label}</span>
    </label>
  );
}
