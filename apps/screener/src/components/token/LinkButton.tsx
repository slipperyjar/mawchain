/** An anchor styled as a kit button (03 §4) for cross-app actions such as Trade and Buy. */
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { cn, type ButtonSize, type ButtonVariant } from '@degen/ui';

export interface LinkButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  icon?: ReactNode;
}

export function LinkButton({
  variant = 'secondary',
  size = 'md',
  block,
  icon,
  className,
  children,
  ...rest
}: LinkButtonProps) {
  const filled = variant === 'primary' || variant === 'buy' || variant === 'sell';
  return (
    <a
      className={cn(
        'dg-btn',
        `dg-btn--${variant}`,
        `dg-btn--${size}`,
        filled && 'dg-btn--filled',
        block && 'dg-btn--block',
        className,
      )}
      {...rest}
    >
      <span className="dg-btn__content">
        {icon && <span className="dg-btn__icon">{icon}</span>}
        <span className="dg-btn__label">{children}</span>
      </span>
    </a>
  );
}
