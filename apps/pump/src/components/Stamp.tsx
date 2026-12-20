/** Stencil stamp that lands once ("DEPLOYED", "GRADUATED"); static with reduced motion (03 §5). */
import { cn } from '@degen/ui';

export function Stamp({
  children,
  tone = 'chem',
  className,
}: {
  children: string;
  tone?: 'chem' | 'bone';
  className?: string;
}) {
  return (
    <span
      role="status"
      className={cn('pump-stamp text-22', tone === 'chem' ? 'text-chem' : 'text-bone', className)}
    >
      {children}
    </span>
  );
}
