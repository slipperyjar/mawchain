/** Minted / max supply in the kit's progress style: `[ 412 / 1000 MINTED ]`. */
import { cn, formatCount } from '@degen/ui';

export function MintProgress({
  minted,
  max,
  size = 'md',
  className,
}: {
  minted: number;
  max: number;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const bps = max > 0 ? Math.min(10_000, Math.floor((minted * 10_000) / max)) : 0;
  const done = max > 0 && minted >= max;
  const text = done ? 'SOLD OUT' : `${formatCount(minted)} / ${formatCount(max)} MINTED`;
  return (
    <div
      className={cn(
        'dg-progress',
        done && 'dg-progress--done',
        size === 'sm' && 'dg-progress--sm',
        className,
      )}
    >
      <div
        className="dg-progress__track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={minted}
        aria-valuetext={text}
        aria-label="Mint progress"
      >
        <div className="dg-progress__fill" style={{ width: `${bps / 100}%` }} />
        <div className="dg-progress__ticks" aria-hidden />
      </div>
      <span className="dg-mark dg-progress__label">[ {text} ]</span>
    </div>
  );
}
