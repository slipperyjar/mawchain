/**
 * A link styled as the kit's `Button` (same `dg-btn` classes), so navigation stays a real `<a>`
 * (middle click, copy link) instead of a button inside an anchor.
 */
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { cn, type ButtonSize, type ButtonVariant } from '@degen/ui';

interface Common {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  block?: boolean;
  className?: string;
  children: ReactNode;
  testId?: string;
}

function classes({ variant = 'secondary', size = 'md', block }: Common) {
  const filled = variant === 'primary' || variant === 'buy' || variant === 'sell';
  return cn(
    'dg-btn no-underline',
    `dg-btn--${variant}`,
    `dg-btn--${size}`,
    filled && 'dg-btn--filled',
    block && 'dg-btn--block',
  );
}

function Content({ icon, children }: Pick<Common, 'icon' | 'children'>) {
  return (
    <span className="dg-btn__content">
      {icon && <span className="dg-btn__icon">{icon}</span>}
      <span className="dg-btn__label">{children}</span>
    </span>
  );
}

/** In-app route. */
export function RouteButton(
  props: Common & { to: string; params?: Record<string, string>; search?: Record<string, string> },
) {
  return (
    <Link
      to={props.to}
      params={props.params}
      search={props.search}
      className={cn(classes(props), props.className)}
      data-testid={props.testId}
    >
      <Content icon={props.icon}>{props.children}</Content>
    </Link>
  );
}

/** Another app of the ecosystem (canonical link from `links()`). */
export function ExternalButton(props: Common & { href: string }) {
  return (
    <a href={props.href} className={cn(classes(props), props.className)} data-testid={props.testId}>
      <Content icon={props.icon}>{props.children}</Content>
    </a>
  );
}
