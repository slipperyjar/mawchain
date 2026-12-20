import { useMemo, useState, type ChangeEvent, type FocusEvent, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Input, type InputProps } from './fields';

/** Any pictograph: the value is read as an emoji address (same test as SDK `looksLikeEmojiAddress`). */
const PICTOGRAPH = /\p{Extended_Pictographic}/u;

export interface AddressInputProps extends Omit<InputProps, 'value' | 'onChange' | 'mono'> {
  /** what the user typed or pasted */
  value: string;
  onValueChange: (value: string) => void;
  /**
   * Typed value → canonical `maw1…`; throws with a readable message. Pass SDK `parseAccountInput`
   * (accounts, `maw1…` or emoji) or a wrapper of `parseRecipient` for fields that take names.
   * The kit does not depend on the SDK, so the parser is a prop.
   */
  parse: (input: string) => string;
  /** the resolved `maw1…`, or null while the value is empty or invalid */
  onResolved?: (address: string | null) => void;
  /** shown under the field when nothing is typed */
  hint?: ReactNode;
}

type Parsed = { address: string; error: null } | { address: null; error: string | null };

function run(parse: (input: string) => string, raw: string): Parsed {
  if (!raw.trim()) return { address: null, error: null };
  try {
    return { address: parse(raw), error: null };
  } catch (e) {
    return { address: null, error: e instanceof Error ? e.message : 'Not a valid address' };
  }
}

/**
 * Address field (03 §6) that takes a `maw1…` address or an emoji address. When the value is an
 * emoji address, the resolved `maw1…` shows under it, so the user sees where funds go. Errors
 * show after the field loses focus, never while the user is still typing.
 */
export function AddressInput({
  value,
  onValueChange,
  parse,
  onResolved,
  hint = 'A maw1… address or an emoji address',
  label = 'Address',
  error: outerError,
  className,
  onBlur,
  placeholder = 'maw1… or emoji',
  ...rest
}: AddressInputProps) {
  const [touched, setTouched] = useState(false);
  const parsed = useMemo(() => run(parse, value), [parse, value]);
  const emoji = PICTOGRAPH.test(value);

  const change = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    onValueChange(next);
    onResolved?.(run(parse, next).address);
  };
  const blur = (e: FocusEvent<HTMLInputElement>) => {
    setTouched(true);
    onBlur?.(e);
  };

  const error = outerError ?? (touched ? parsed.error : null);
  const resolved =
    parsed.address && emoji ? (
      <span className="dg-addrin__resolved">
        <span className="dg-addrin__arrow" aria-hidden>
          →
        </span>
        <span className="dg-mono dg-addrin__addr">{parsed.address}</span>
      </span>
    ) : null;

  return (
    <Input
      {...rest}
      label={label}
      value={value}
      onChange={change}
      onBlur={blur}
      placeholder={placeholder}
      autoComplete="off"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      inputMode="text"
      error={error || undefined}
      hint={resolved ?? hint}
      className={cn('dg-addrin__control', emoji && 'dg-addrin__control--emoji', className)}
      wrapperClassName={cn('dg-addrin', rest.wrapperClassName)}
    />
  );
}
