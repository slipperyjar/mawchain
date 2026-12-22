/**
 * Seal that settles once ("Deployed", "Graduated"): an ink pill with a check in the MAW look,
 * static with reduced motion (03 §5, §11).
 */
import { cn } from '@degen/ui';
import { Check } from 'lucide-react';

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
      className={cn('pump-stamp', tone === 'bone' && 'pump-stamp--soft', className)}
    >
      <Check size={14} strokeWidth={2.25} aria-hidden />
      {children}
    </span>
  );
}
