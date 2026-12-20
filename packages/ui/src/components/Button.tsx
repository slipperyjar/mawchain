import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export type ButtonVariant = 'primary' | 'buy' | 'sell' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary = chem CTA; buy/sell = up/down fills (their meaning, 03 §2) */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** shows a spinner, keeps the width, blocks clicks, sets aria-busy */
  loading?: boolean;
  /** full width */
  block?: boolean;
  /** icon before the label */
  icon?: ReactNode;
  /** icon after the label */
  iconEnd?: ReactNode;
}

/**
 * Button (03 §4): crate corners on filled CTAs, hard stamp shadow, 1px press.
 * Labels follow 03 §9: «Deploy coin», «Buy», «Swap», «Claim name».
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    block = false,
    icon,
    iconEnd,
    className,
    children,
    disabled,
    type = 'button',
    onClick,
    ...rest
  },
  ref,
) {
  const filled = variant === 'primary' || variant === 'buy' || variant === 'sell';
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'dg-btn',
        `dg-btn--${variant}`,
        `dg-btn--${size}`,
        filled && 'dg-btn--filled',
        block && 'dg-btn--block',
        loading && 'dg-btn--loading',
        className,
      )}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      {...rest}
    >
      <span className="dg-btn__content">
        {icon && <span className="dg-btn__icon">{icon}</span>}
        {children !== undefined && <span className="dg-btn__label">{children}</span>}
        {iconEnd && <span className="dg-btn__icon">{iconEnd}</span>}
      </span>
      {loading && <Spinner className="dg-btn__spinner" />}
    </button>
  );
});

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'aria-label'
> {
  /** required: icon-only controls need an accessible name */
  label: string;
  size?: ButtonSize;
  variant?: 'ghost' | 'secondary';
  /** pressed state for toggles */
  pressed?: boolean;
  children: ReactNode;
}

/** Square icon-only button; the label doubles as the tooltip title. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, size = 'md', variant = 'ghost', pressed, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={cn('dg-iconbtn', `dg-iconbtn--${size}`, `dg-iconbtn--${variant}`, className)}
      {...rest}
    >
      {children}
    </button>
  );
});

/** Stencil spinner: four crate ticks rotating. Static under reduced motion. */
export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return (
    <span className={cn('dg-spinner', className)} role="status" aria-label={label}>
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}
