/**
 * NFT activity (P15 §1): mints, listings, cancels, sales, offers, transfers, newest first, with
 * the tx in Scan. Used by the collection, the item and the profile.
 */
import type { NftActivity } from '@degen/types';
import { DataTable, links, shortHash, TimeAgo, type Column } from '@degen/ui';
import { Degen } from './Degen';
import { itemLabel } from './NftImage';
import { ProfileLink } from './ProfileLink';

const KIND: Record<NftActivity['kind'], string> = {
  mint: 'Mint',
  list: 'List',
  cancel: 'Cancel',
  sale: 'Sale',
  offer: 'Offer',
  transfer: 'Transfer',
};

export function ActivityTable({
  rows,
  loading,
  error,
  onRetry,
  onEndReached,
  showCollection,
  label = 'Activity',
}: {
  rows: NftActivity[] | undefined;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  onEndReached?: () => void;
  showCollection?: boolean;
  label?: string;
}) {
  const columns: Array<Column<NftActivity>> = [
    {
      id: 'kind',
      header: 'Event',
      width: '96px',
      cell: (a) => (
        <span className={a.kind === 'sale' ? 'font-semibold text-up' : 'text-bone'}>
          {KIND[a.kind]}
        </span>
      ),
    },
    {
      id: 'item',
      header: 'Item',
      width: 'minmax(120px, 1.4fr)',
      cell: (a) =>
        a.nftId ? (
          <a
            href={`/c/${a.collection}/${a.nftId}`}
            className="font-mono text-bone no-underline hover:text-chem"
          >
            {itemLabel(a.nftId)}
          </a>
        ) : showCollection ? (
          <a href={`/c/${a.collection}`} className="text-bone-dim no-underline hover:text-chem">
            Collection
          </a>
        ) : (
          <span className="text-bone-faint">Any item</span>
        ),
    },
    { id: 'price', header: 'Price', align: 'right', cell: (a) => <Degen value={a.price} /> },
    {
      id: 'from',
      header: 'From',
      hideOnMobile: true,
      cell: (a) =>
        a.from ? <ProfileLink address={a.from} /> : <span className="text-bone-faint">—</span>,
    },
    {
      id: 'to',
      header: 'To',
      hideOnMobile: true,
      cell: (a) =>
        a.to ? <ProfileLink address={a.to} /> : <span className="text-bone-faint">—</span>,
    },
    {
      id: 'time',
      header: 'Time',
      align: 'right',
      width: '96px',
      cell: (a) => (
        <a
          href={links().scan.tx(a.txHash)}
          target="_blank"
          rel="noopener noreferrer"
          title={`Tx ${shortHash(a.txHash)} in Scan`}
          className="text-bone-dim no-underline hover:text-chem"
        >
          <TimeAgo ts={a.ts} />
        </a>
      ),
    },
  ];
  return (
    <DataTable
      label={label}
      columns={columns}
      rows={rows}
      rowKey={(a) => a.id}
      loading={loading}
      error={error ? 'Could not load activity' : undefined}
      onRetry={onRetry}
      manualSort
      height={560}
      onEndReached={onEndReached}
    />
  );
}
