/**
 * A link styled as the kit's `Button` (same `dg-btn` classes), so navigation stays a real `<a>`
 * (middle click, copy link) instead of a button inside an anchor. `to` is a route of this app;
 * `href` opens another app or X in a new tab.
 */
import { cn, type ButtonSize, type ButtonVariant } from '@degen/ui';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

type Target =
  | { to: '/' | '/leaderboard' | '/referrals' | '/badges'; href?: never }
  | { href: string; to?: never };

export type LinkButtonProps = Target & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconEnd?: ReactNode;
  children: ReactNode;
};

export function LinkButton({
  variant = 'secondary',
  size = 'md',
  iconEnd,
  children,
  ...target
}: LinkButtonProps) {
  const filled = variant === 'primary' || variant === 'buy' || variant === 'sell';
  const className = cn(
    'dg-btn no-underline',
    `dg-btn--${variant}`,
    `dg-btn--${size}`,
    filled && 'dg-btn--filled',
  );
  const inner = (
    <span className="dg-btn__content">
      <span className="dg-btn__label">{children}</span>
      {iconEnd && (
        <span className="dg-btn__icon" aria-hidden>
          {iconEnd}
        </span>
      )}
    </span>
  );
  if (target.to)
    return (
      <Link to={target.to} className={className}>
        {inner}
      </Link>
    );
  return (
    <a href={target.href} target="_blank" rel="noopener noreferrer" className={className}>
      {inner}
    </a>
  );
}
