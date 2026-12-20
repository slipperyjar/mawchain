/**
 * Analytics (P15 §2): floor and volume over time (hourly for 7 days or daily for 90), the
 * distribution of listing prices, and the top holders. Each chart has its numbers as a table
 * below it for screen readers and exact values.
 */
import { useDegen } from '@degen/react';
import type { NftCollection } from '@degen/types';
import {
  EmptyState,
  ErrorState,
  NotchedCard,
  SegmentedControl,
  Skeleton,
  formatCount,
  formatPct,
} from '@degen/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { nftKeys } from '../../hooks/keys';
import { priceHistogram } from '../../lib/analytics';
import { fmtDegen } from '../../lib/money';
import { FloorVolumeChart, PriceHistogram } from '../charts';
import { ProfileLink } from '../ProfileLink';

export function AnalyticsTab({ c }: { c: NftCollection }) {
  const { api } = useDegen();
  const [tf, setTf] = useState<'1h' | '1d'>('1d');
  const history = useQuery({
    queryKey: nftKeys.history(c.address, tf),
    queryFn: ({ signal }) => api.nftHistory(c.address, tf, signal),
    refetchInterval: 60_000,
  });
  const listings = useQuery({
    queryKey: [...nftKeys.itemsOf(c.address), 'histogram'],
    queryFn: ({ signal }) =>
      api.nftItems(c.address, { listed: true, sort: 'price_asc', limit: 200 }, signal),
    staleTime: 30_000,
  });
  const holders = useQuery({
    queryKey: nftKeys.holders(c.address),
    queryFn: ({ signal }) => api.nftHolders(c.address, 20, signal),
    staleTime: 60_000,
  });
  const bins = useMemo(
    () =>
      priceHistogram(
        (listings.data?.items ?? []).flatMap((it) =>
          it.listing ? [BigInt(it.listing.price)] : [],
        ),
      ),
    [listings.data],
  );
  const points = history.data ?? [];
  const hasSales = points.some((p) => p.sales > 0 || p.floor !== null);

  return (
    <div className="grid gap-gap-lg lg:grid-cols-2">
      <NotchedCard
        title="Floor and volume"
        marking="[ CHART-01 ]"
        className="lg:col-span-2"
        actions={
          <SegmentedControl
            label="Bucket"
            size="sm"
            value={tf}
            onChange={setTf}
            options={[
              { value: '1h', label: '7d · 1h' },
              { value: '1d', label: '90d · 1d' },
            ]}
          />
        }
      >
        {history.isError ? (
          <ErrorState compact onRetry={() => void history.refetch()} />
        ) : history.isLoading ? (
          <Skeleton height={260} />
        ) : !hasSales ? (
          <EmptyState compact phrase="Radio silent. Waiting for the first trade." />
        ) : (
          <>
            <FloorVolumeChart points={points} tf={tf} />
            <details className="mt-2 text-13">
              <summary className="cursor-pointer text-bone-faint">Show as table</summary>
              <table className="mt-2 w-full font-mono text-12">
                <thead>
                  <tr className="text-left text-bone-faint">
                    <th>Time</th>
                    <th className="text-right">Floor</th>
                    <th className="text-right">Volume</th>
                    <th className="text-right">Sales</th>
                  </tr>
                </thead>
                <tbody>
                  {points
                    .filter((p) => p.sales > 0 || p.floor !== null)
                    .map((p) => (
                      <tr key={p.t} className="border-t border-line">
                        <td>{new Date(p.t).toLocaleString()}</td>
                        <td className="text-right">{p.floor ? fmtDegen(p.floor) : '—'}</td>
                        <td className="text-right">{fmtDegen(p.volume)}</td>
                        <td className="text-right">{p.sales}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </details>
          </>
        )}
      </NotchedCard>

      <NotchedCard title="Listing prices" marking="[ CHART-02 ]">
        {listings.isError ? (
          <ErrorState compact onRetry={() => void listings.refetch()} />
        ) : listings.isLoading ? (
          <Skeleton height={160} />
        ) : bins.length === 0 ? (
          <EmptyState compact phrase="No listings to chart." />
        ) : (
          <>
            <PriceHistogram bins={bins} />
            <p className="mark m-0 mt-1">
              [ {formatCount(bins.reduce((s, b) => s + b.count, 0))} CHEAPEST LISTINGS ]
            </p>
          </>
        )}
      </NotchedCard>

      <NotchedCard title="Top holders" marking="[ CHART-03 ]">
        {holders.isError ? (
          <ErrorState compact onRetry={() => void holders.refetch()} />
        ) : holders.isLoading ? (
          <Skeleton height={160} />
        ) : !holders.data?.length ? (
          <EmptyState compact phrase="Nothing minted yet." />
        ) : (
          <ol className="m-0 grid list-none gap-1.5 p-0">
            {holders.data.map((h, i) => (
              <li
                key={h.address}
                className="grid grid-cols-[24px_1fr_auto] items-center gap-2 text-13"
              >
                <span className="font-mono text-bone-faint">{i + 1}</span>
                <span className="grid gap-0.5">
                  <ProfileLink address={h.address} name={h.name} />
                  <span className="block h-1 bg-mud-800" aria-hidden>
                    <span
                      className="block h-1 bg-khaki"
                      style={{ width: `${Math.min(100, Number.parseFloat(h.pct) || 0)}%` }}
                    />
                  </span>
                </span>
                <span className="text-right font-mono text-bone">
                  {formatCount(h.count)} <span className="text-bone-faint">{formatPct(h.pct)}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </NotchedCard>
    </div>
  );
}
