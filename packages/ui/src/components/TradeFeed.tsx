import { DENOM } from '@degen/config';
import type { Address, Trade } from '@degen/types';
import { ExternalLink } from 'lucide-react';
import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { formatAmount, formatCompact, formatPrice } from '../lib/format';
import { links } from '../lib/links';
import { DataTable, type Column } from './DataTable';
import { Badge, EmptyState } from './feedback';
import { AddressLabel } from './labels';
import { TimeAgo } from './numbers';

export interface TrackedLabel {
  label: string;
  /** tracker palette index 1..8 (03 §2) */
  tag: number;
}

export interface TradeFeedProps {
  trades: Trade[] | null | undefined;
  /** token decimals and symbol for the token amount column */
  tokenDecimals: number;
  tokenSymbol: string;
  /** show mcap instead of price */
  showMcap?: boolean;
  /** tracked wallets → label and tracker colour (P13) */
  tracked?: Record<Address, TrackedLabel>;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onEndReached?: () => void;
  /** makes the trader a button (e.g. filter the feed to that maker) */
  onTraderClick?: (address: Address) => void;
  /** trader currently filtered on: rendered pressed */
  activeTrader?: Address | null;
  height?: number | string;
  className?: string;
}

const TAG_TONE = {
  creator: 'bone',
  sniper: 'wait',
  bundler: 'wait',
  insider: 'wait',
  tracked: 'chem',
} as const;

/** Live trade list: side colour, new-row flash, sniper / creator / tracked tags. */
export function TradeFeed({
  trades,
  tokenDecimals,
  tokenSymbol,
  showMcap = false,
  tracked,
  loading,
  error,
  onRetry,
  onEndReached,
  onTraderClick,
  activeTrader,
  height = 420,
  className,
}: TradeFeedProps) {
  const columns = useMemo<Array<Column<Trade>>>(
    () => [
      {
        id: 'age',
        header: 'Age',
        width: '64px',
        cell: (t) => <TimeAgo ts={t.ts} />,
      },
      {
        id: 'side',
        header: 'Side',
        width: '72px',
        cell: (t) => (
          <span className={cn('dg-mono dg-side', `dg-side--${t.side}`)}>
            {t.side === 'buy' ? 'BUY' : 'SELL'}
          </span>
        ),
      },
      {
        id: 'quote',
        header: DENOM.display,
        width: 'minmax(84px, 1fr)',
        align: 'right',
        cell: (t) => (
          <span className={cn('dg-mono', t.side === 'buy' ? 'dg-tone--up' : 'dg-tone--down')}>
            {formatAmount(t.quoteAmount, DENOM.exponent, { compact: true })}
          </span>
        ),
      },
      {
        id: 'token',
        header: tokenSymbol,
        width: 'minmax(84px, 1fr)',
        align: 'right',
        hideOnMobile: true,
        cell: (t) => (
          <span className="dg-mono">
            {formatAmount(t.tokenAmount, tokenDecimals, { compact: true })}
          </span>
        ),
      },
      {
        id: 'price',
        header: showMcap ? 'MCap' : 'Price',
        width: 'minmax(96px, 1fr)',
        align: 'right',
        hideOnMobile: true,
        cell: (t) => (
          <span className="dg-mono dg-tone--dim">
            {showMcap ? formatCompact(t.mcapQuote) : formatPrice(t.priceQuote)}
          </span>
        ),
      },
      {
        id: 'trader',
        header: 'Trader',
        width: 'minmax(150px, 1.6fr)',
        cell: (t) => {
          const tr = tracked?.[t.trader];
          const label = (
            <AddressLabel
              address={t.trader}
              name={t.traderName}
              copy={false}
              href={onTraderClick ? null : undefined}
              tag={tr?.tag}
              label={tr?.label}
            />
          );
          return (
            <span className="dg-feed__trader">
              {onTraderClick ? (
                <button
                  type="button"
                  className="dg-feed__maker"
                  aria-pressed={activeTrader === t.trader}
                  title={activeTrader === t.trader ? 'Show all makers' : 'Only this maker'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTraderClick(t.trader);
                  }}
                >
                  {label}
                </button>
              ) : (
                label
              )}
              {t.tags
                .filter((g) => g !== 'tracked' || !tr)
                .map((g) => (
                  <Badge key={g} tone={TAG_TONE[g]}>
                    {g.toUpperCase()}
                  </Badge>
                ))}
            </span>
          );
        },
      },
      {
        id: 'tx',
        header: <span className="dg-sr-only">Transaction</span>,
        width: '40px',
        align: 'right',
        cell: (t) => (
          <a
            href={links().scan.tx(t.txHash)}
            target="_blank"
            rel="noopener noreferrer"
            className="dg-feed__tx"
            aria-label={`Open transaction ${t.txHash.slice(0, 8)} in Scan`}
            onClick={(e) => e.stopPropagation()}
          >
            <ExternalLink size={13} strokeWidth={1.5} />
          </a>
        ),
      },
    ],
    [tokenDecimals, tokenSymbol, showMcap, tracked, onTraderClick, activeTrader],
  );
  return (
    <DataTable
      className={cn('dg-feed', className)}
      label="Trades"
      columns={columns}
      rows={trades}
      rowKey={(t) => t.id}
      rowTone={(t) => (t.side === 'buy' ? 'up' : 'down')}
      loading={loading}
      error={error}
      onRetry={onRetry}
      onEndReached={onEndReached}
      height={height}
      empty={<EmptyState compact phrase="Radio silent. Waiting for the first trade." />}
    />
  );
}
