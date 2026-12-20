/**
 * A link to another app styled as the kit's `Button` (same `dg-btn` classes), so navigation stays a
 * real `<a>` (middle click, copy link) instead of a button inside an anchor.
 */
import type { ReactNode } from 'react';
import { cn, type ButtonSize, type ButtonVariant } from '@degen/ui';

export interface LinkButtonProps {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

export function LinkButton({
  href,
  variant = 'secondary',
  size = 'md',
  children,
}: LinkButtonProps) {
  const filled = variant === 'primary' || variant === 'buy' || variant === 'sell';
  return (
    <a
      href={href}
      className={cn(
        'dg-btn no-underline',
        `dg-btn--${variant}`,
        `dg-btn--${size}`,
        filled && 'dg-btn--filled',
      )}
    >
      <span className="dg-btn__content">
        <span className="dg-btn__label">{children}</span>
      </span>
    </a>
  );
}
