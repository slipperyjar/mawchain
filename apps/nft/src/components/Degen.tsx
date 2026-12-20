/** A DEGEN amount in mono: `12.5 DEGEN` (compact above 1,000), `—` when absent. */
import { DENOM } from '@degen/config';
import { cn, MonoValue } from '@degen/ui';
import { fmtDegen } from '../lib/money';

export function Degen({
  value,
  compact,
  unit = true,
  className,
}: {
  value: string | bigint | null | undefined;
  compact?: boolean;
  unit?: boolean;
  className?: string;
}) {
  if (value === null || value === undefined || value === '')
    return <span className={cn('font-mono text-bone-faint', className)}>—</span>;
  return (
    <MonoValue className={className}>
      {fmtDegen(value, compact ? { compact: true } : undefined)}
      {unit && <span className="ml-1 text-[0.8em] text-bone-faint">{DENOM.display}</span>}
    </MonoValue>
  );
}
