/** Countdown on the chain clock (P15 §3): `2d 04:11:09`, mono, tabular. */
import { cn } from '@degen/ui';
import { useChainClock } from '../hooks/useChainClock';
import { formatCountdown } from '../lib/phases';

export function Timer({ to, className }: { to: number; className?: string }) {
  const { now } = useChainClock();
  return (
    <time
      dateTime={new Date(to).toISOString()}
      title={new Date(to).toLocaleString()}
      className={cn('font-mono tabular', className)}
    >
      {formatCountdown(to - now)}
    </time>
  );
}
