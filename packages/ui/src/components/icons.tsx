import type { SVGProps } from 'react';
import { cn } from '../lib/cn';

export interface KitIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  /** px, default 16 */
  size?: number;
  /** accessible name; omit for a decorative icon (hidden from assistive tech) */
  title?: string;
}

/**
 * Quick-buy bolt (P13): drawn on the 24px insignia grid with the 1.5px kit stroke (03 §4), so the
 * one-click Buy buttons carry a kit icon instead of an emoji. Inherits `currentColor`.
 */
export function BoltIcon({ size = 16, title, className, ...rest }: KitIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinejoin="round"
      strokeLinecap="round"
      className={cn('dg-icon', className)}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      {...rest}
    >
      <path d="M13.5 2.5 5 13.5h6l-1.5 8 8.5-11h-6l1.5-8Z" />
    </svg>
  );
}
