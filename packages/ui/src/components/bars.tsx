import type { Holder } from '@degen/types';
import { cn } from '../lib/cn';
import { decToNumber } from '../lib/decimal';
import { formatBps, formatCompact, formatPct } from '../lib/format';
import { Badge, EmptyState, ErrorState, Skeleton, type BadgeTone } from './feedback';
import { AddressLabel } from './labels';

// ---------------------------------------------------------------------------------------------

export interface ProgressBarProps {
  /** 0..10000 */
  valueBps: number;
  /** stencil label; `{pct}` is replaced, default `{pct} TO GRADUATION` */
  label?: string;
  /** graduated: full bar, label `GRADUATED` */
  complete?: boolean;
  /** `sm`: one line (thin bar + label to the right) for dense table cells */
  size?: 'md' | 'sm';
  className?: string;
}

/** Bonding-curve progress with the `[ 64% TO GRADUATION ]` marking (P07 §3). */
export function ProgressBar({
  valueBps,
  label = '{pct} TO GRADUATION',
  complete,
  size = 'md',
  className,
}: ProgressBarProps) {
  const bps = complete ? 10000 : Math.max(0, Math.min(10000, Math.trunc(valueBps)));
  const pct = formatBps(bps);
  const text = complete ? 'GRADUATED' : label.replace('{pct}', pct);
  return (
    <div
      className={cn(
        'dg-progress',
        complete && 'dg-progress--done',
        size === 'sm' && 'dg-progress--sm',
        className,
      )}
    >
      <div
        className="dg-progress__track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(bps / 100)}
        aria-valuetext={text}
        aria-label={complete ? 'Bonding curve complete' : 'Bonding curve progress'}
      >
        <div className="dg-progress__fill" style={{ width: `${bps / 100}%` }} />
        <div className="dg-progress__ticks" aria-hidden />
      </div>
      <span className="dg-mark dg-progress__label">[ {text} ]</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

export interface DepthBarProps {
  /** buy side (count or quote volume Dec) */
  buy: string | number;
  sell: string | number;
  buyLabel?: string;
  sellLabel?: string;
  /** show values as compact numbers */
  compact?: boolean;
  className?: string;
}

/** Buy vs sell pressure split in up/down (txns or volume of a window). */
export function DepthBar({
  buy,
  sell,
  buyLabel = 'Buys',
  sellLabel = 'Sells',
  compact = true,
  className,
}: DepthBarProps) {
  const b = Math.max(0, decToNumber(String(buy)));
  const s = Math.max(0, decToNumber(String(sell)));
  const total = b + s;
  const share = total > 0 ? (b / total) * 100 : 50;
  const show = (v: string | number) => (compact ? formatCompact(String(v)) : String(v));
  return (
    <div className={cn('dg-depth', className)}>
      <div className="dg-depth__labels">
        <span className="dg-tone--up">
          {buyLabel} <span className="dg-mono">{show(buy)}</span>
        </span>
        <span className="dg-tone--down">
          <span className="dg-mono">{show(sell)}</span> {sellLabel}
        </span>
      </div>
      <div
        className="dg-depth__track"
        role="img"
        aria-label={`${buyLabel} ${show(buy)}, ${sellLabel} ${show(sell)}`}
      >
        <div className="dg-depth__buy" style={{ width: `${share}%` }} />
        <div className="dg-depth__sell" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

const HOLDER_TAG_TONE: Record<Holder['tags'][number], BadgeTone> = {
  creator: 'bone',
  curve: 'olive',
  pool: 'olive',
  burn: 'olive',
  module: 'olive',
  sniper: 'wait',
  bundler: 'wait',
  insider: 'wait',
};

export interface HolderBarsProps {
  holders: Holder[] | null | undefined;
  /** how many rows to show (default 10) */
  limit?: number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  className?: string;
}

/** Top-holder distribution with tags (curve, pool, creator, sniper…). */
export function HolderBars({
  holders,
  limit = 10,
  loading,
  error,
  onRetry,
  className,
}: HolderBarsProps) {
  if (error) return <ErrorState compact message={error} onRetry={onRetry} />;
  if (!holders || holders.length === 0) {
    if (loading) {
      return (
        <div className={cn('dg-holders', className)} aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} height={18} />
          ))}
        </div>
      );
    }
    return (
      <EmptyState
        compact
        phrase="Nothing deployed yet."
        hint="Holders appear after the first buy."
      />
    );
  }
  const rows = holders.slice(0, limit);
  const max = Math.max(...rows.map((h) => decToNumber(h.pct)), 0.0001);
  return (
    <ol className={cn('dg-holders', className)} aria-label="Top holders">
      {rows.map((h, i) => (
        <li key={h.address} className="dg-holders__row">
          <span className="dg-mono dg-holders__rank">{String(i + 1).padStart(2, '0')}</span>
          <span className="dg-holders__who">
            <AddressLabel address={h.address} name={h.name} copy={false} />
            {h.tags.map((t) => (
              <Badge key={t} tone={HOLDER_TAG_TONE[t]}>
                {t.toUpperCase()}
              </Badge>
            ))}
          </span>
          <span className="dg-holders__bar" aria-hidden>
            <span style={{ width: `${(decToNumber(h.pct) / max) * 100}%` }} />
          </span>
          <span className="dg-mono dg-holders__pct">{formatPct(h.pct, 2)}</span>
        </li>
      ))}
    </ol>
  );
}
