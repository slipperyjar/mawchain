import { DENOM } from '@degen/config';
import type { HTMLAttributes, ReactNode } from 'react';
import { CoinIcon } from '../brand/Brand';
import { useNow } from '../hooks/useNow';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { cn } from '../lib/cn';
import {
  formatAbsoluteTime,
  formatAmount,
  formatChange,
  formatCompact,
  formatFull,
  formatPriceParts,
  formatTimeAgo,
  timeAgoRefreshMs,
  type AmountFormat,
} from '../lib/format';
import { baseToDec, safeBigInt } from '../lib/decimal';
import { Tooltip } from './overlay';

// ---------------------------------------------------------------------------------------------
// Rolling digits (03 §5: prices roll, they do not flicker)

/** Text whose digits roll vertically when they change. Instant under reduced motion. */
export function RollingText({ text, className }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <span className={className}>{text}</span>;
  const chars = [...text];
  return (
    <span className={cn('dg-roll', className)}>
      <span className="dg-sr-only">{text}</span>
      <span aria-hidden className="dg-roll__vis">
        {chars.map((c, i) => {
          const key = chars.length - i; // keyed from the right: columns keep identity as values grow
          if (c < '0' || c > '9') {
            return (
              <span key={`s${key}`} className="dg-roll__sym">
                {c}
              </span>
            );
          }
          return (
            <span key={`d${key}`} className="dg-roll__col">
              <span
                className="dg-roll__strip"
                style={{ transform: `translateY(${-Number(c) * 10}%)` }}
              >
                {'0123456789'.split('').map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------

export interface MonoValueProps extends HTMLAttributes<HTMLSpanElement> {
  children: ReactNode;
  /** roll digits on change (pass a string child) */
  roll?: boolean;
  tone?: 'bone' | 'dim' | 'faint' | 'up' | 'down' | 'wait' | 'chem';
}

/** Geist Mono + tabular numbers for any number on screen (03 §3). */
export function MonoValue({ children, roll, tone, className, ...rest }: MonoValueProps) {
  return (
    <span className={cn('dg-mono dg-value', tone && `dg-tone--${tone}`, className)} {...rest}>
      {roll && typeof children === 'string' ? <RollingText text={children} /> : children}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------

export interface PriceProps {
  /** Dec string (02 §1.2): DEGEN per 1 whole token */
  value: string | null | undefined;
  /** unit after the number; defaults to the native display denom */
  unit?: string | null;
  roll?: boolean;
  className?: string;
  /** tooltip with the full value (default on) */
  tooltip?: boolean;
}

/** Price with subscript zeros: 0.0₅4231 (03 §6). */
export function Price({
  value,
  unit = DENOM.display,
  roll,
  className,
  tooltip = true,
}: PriceProps) {
  if (value === null || value === undefined || value === '') {
    return <span className={cn('dg-mono dg-value dg-tone--faint', className)}>—</span>;
  }
  const p = formatPriceParts(value);
  const head = `${p.sign}${p.int}.`;
  const body =
    p.zeros !== null ? (
      <>
        <Txt roll={roll} text={`${head}0`} />
        <sub className="dg-price__zeros" aria-hidden>
          {p.zeros}
        </sub>
        <span className="dg-sr-only">{` (${p.zeros} zeros) `}</span>
        <Txt roll={roll} text={p.frac} />
      </>
    ) : (
      <Txt roll={roll} text={`${p.sign}${p.int}${p.frac ? `.${p.frac}` : ''}`} />
    );
  const node = (
    <span className={cn('dg-mono dg-value dg-price', className)}>
      {body}
      {unit && <span className="dg-unit">{unit}</span>}
    </span>
  );
  return tooltip ? (
    <Tooltip content={`${formatFull(value, 18)}${unit ? ` ${unit}` : ''}`}>{node}</Tooltip>
  ) : (
    node
  );
}

function Txt({ roll, text }: { roll?: boolean; text: string }) {
  return roll ? <RollingText text={text} /> : <>{text}</>;
}

// ---------------------------------------------------------------------------------------------

export interface AmountProps {
  /** integer base units (02 §1.1) */
  value: string | bigint | null | undefined;
  decimals: number;
  /** ticker; defaults to the native display denom; null hides it */
  symbol?: string | null;
  /** show the DEGEN coin glyph for the native coin */
  coin?: boolean;
  format?: AmountFormat;
  tone?: MonoValueProps['tone'];
  className?: string;
}

/** Base units → display by decimals, truncated; exact value in the tooltip. */
export function Amount({
  value,
  decimals,
  symbol = DENOM.display,
  coin = false,
  format,
  tone,
  className,
}: AmountProps) {
  if (value === null || value === undefined || value === '') {
    return <span className={cn('dg-mono dg-value dg-tone--faint', className)}>—</span>;
  }
  const raw = typeof value === 'bigint' ? value : safeBigInt(value);
  const text = formatAmount(raw, decimals, format);
  const full = formatFull(baseToDec(raw, decimals), decimals);
  return (
    <Tooltip content={`${full}${symbol ? ` ${symbol}` : ''}`}>
      <span className={cn('dg-mono dg-value dg-amount', tone && `dg-tone--${tone}`, className)}>
        {coin && symbol === DENOM.display && <CoinIcon size={13} className="dg-amount__coin" />}
        {text}
        {symbol && <span className="dg-unit">{symbol}</span>}
      </span>
    </Tooltip>
  );
}

// ---------------------------------------------------------------------------------------------

export interface ChangeProps {
  /** signed percent Dec, e.g. "12.4" or "-3.1" */
  value: string | number | null | undefined;
  className?: string;
  /** filled pill instead of plain text */
  pill?: boolean;
}

/** `+12.4%` / `−3.1%` coloured by sign (03 §6). */
export function Change({ value, className, pill }: ChangeProps) {
  if (value === null || value === undefined || value === '') {
    return <span className={cn('dg-mono dg-value dg-tone--faint', className)}>—</span>;
  }
  const { text, dir } = formatChange(value);
  return (
    <span
      className={cn(
        'dg-mono dg-value dg-change',
        `dg-change--${dir}`,
        pill && 'dg-change--pill',
        className,
      )}
    >
      {text}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------

export interface CompactProps {
  value: string | number | bigint | null | undefined;
  prefix?: ReactNode;
  suffix?: ReactNode;
  className?: string;
  tone?: MonoValueProps['tone'];
}

/** `1.24K`, `3.4M`; the full value shows in the tooltip (03 §6). */
export function Compact({ value, prefix, suffix, className, tone }: CompactProps) {
  if (value === null || value === undefined || value === '') {
    return <span className={cn('dg-mono dg-value dg-tone--faint', className)}>—</span>;
  }
  return (
    <Tooltip content={formatFull(value, 6)}>
      <span className={cn('dg-mono dg-value', tone && `dg-tone--${tone}`, className)}>
        {prefix}
        {formatCompact(value)}
        {suffix && <span className="dg-unit">{suffix}</span>}
      </span>
    </Tooltip>
  );
}

// ---------------------------------------------------------------------------------------------

export interface TimeAgoProps {
  /** unix ms */
  ts: number;
  className?: string;
  /** suffix like " ago"; tables use none */
  suffix?: string;
}

/** Live relative time (`12s`, `4m`, `3h`); absolute local time in the tooltip (03 §6). */
export function TimeAgo({ ts, className, suffix = '' }: TimeAgoProps) {
  const now = useNow(timeAgoRefreshMs(ts));
  const abs = formatAbsoluteTime(ts);
  return (
    <Tooltip content={abs}>
      <time
        dateTime={new Date(ts).toISOString()}
        className={cn('dg-mono dg-value dg-timeago', className)}
      >
        {formatTimeAgo(ts, now)}
        {suffix}
      </time>
    </Tooltip>
  );
}
