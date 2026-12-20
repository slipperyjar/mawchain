/**
 * A link that looks like the kit's Button (same `dg-btn` classes TradePanel uses for its own
 * links): navigation stays a real `<a href>` (middle click, copy link), never a button in a link.
 */
import { cn, type ButtonSize, type ButtonVariant } from '@degen/ui';
import type { AnchorHTMLAttributes, ReactNode } from 'react';

export interface LinkButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  icon?: ReactNode;
  /** external link: new tab without opener or referrer */
  external?: boolean;
}

export function LinkButton({
  href,
  variant = 'secondary',
  size = 'md',
  block,
  icon,
  external,
  className,
  children,
  ...rest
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
        block && 'dg-btn--block',
        className,
      )}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      {...rest}
    >
      <span className="dg-btn__content">
        {icon && <span className="dg-btn__icon">{icon}</span>}
        <span className="dg-btn__label">{children}</span>
      </span>
    </a>
  );
}
