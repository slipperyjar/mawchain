/**
 * Active offers (P15 §2): item offers and collection offers with price, quantity left, bidder and
 * expiry. The bidder can cancel (the escrow comes back); a holder can accept.
 */
import { DENOM } from '@degen/config';
import { useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import type { Offer } from '@degen/types';
import { Button, DataTable, EmptyState, formatCount, formatTimeAgo, type Column } from '@degen/ui';
import { useState } from 'react';
import { useTxAction } from '../hooks/useTxAction';
import { Degen } from './Degen';
import { AcceptOfferDialog } from './dialogs/AcceptOfferDialog';
import { lotLabel } from './NftImage';
import { ProfileLink } from './ProfileLink';

export function OffersList({
  offers,
  loading,
  error,
  onRetry,
  royaltyOf,
  canAccept,
  presetId,
  label = 'Offers',
  emptyHint,
}: {
  offers: Offer[] | undefined;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  /** royalty of the offer's collection (for "You receive") */
  royaltyOf: (o: Offer) => number;
  /** whether the connected wallet holds something this offer takes */
  canAccept: (o: Offer) => boolean;
  presetId?: string;
  label?: string;
  emptyHint?: string;
}) {
  const wallet = useWallet();
  const me = wallet.address;
  const { run, busy } = useTxAction();
  const [accepting, setAccepting] = useState<Offer | null>(null);
  const [cancelling, setCancelling] = useState<number | null>(null);

  const cancel = async (o: Offer) => {
    if (!me) return;
    setCancelling(o.id);
    try {
      await run([msgs.nftmarket.cancelOffer({ bidder: me, offerId: String(o.id) })], {
        description: `Cancelling offer of ${o.remaining} × ${DENOM.display}`,
        collection: o.collection,
      });
    } catch {
      /* the toast already shows the failure */
    } finally {
      setCancelling(null);
    }
  };

  const columns: Array<Column<Offer>> = [
    {
      id: 'what',
      header: 'For',
      cell: (o) =>
        o.kind === 'item' && o.nftId ? (
          <a
            href={`/c/${o.collection}/${o.nftId}`}
            className="font-mono text-bone no-underline hover:text-chem"
          >
            {lotLabel(o.nftId)}
          </a>
        ) : (
          <span className="text-bone">Any item</span>
        ),
    },
    {
      id: 'price',
      header: 'Price each',
      align: 'right',
      cell: (o) => <Degen value={o.pricePerItem} />,
    },
    {
      id: 'qty',
      header: 'Left',
      align: 'right',
      cell: (o) => (
        <span className="font-mono">
          {formatCount(o.remaining)}
          {o.quantity > 1 && <span className="text-bone-faint"> / {formatCount(o.quantity)}</span>}
        </span>
      ),
    },
    {
      id: 'bidder',
      header: 'Bidder',
      hideOnMobile: true,
      cell: (o) => <ProfileLink address={o.bidder} />,
    },
    {
      id: 'exp',
      header: 'Expires',
      hideOnMobile: true,
      cell: (o) =>
        o.expiresAt ? (
          <span title={new Date(o.expiresAt).toLocaleString()}>
            in {formatTimeAgo(Date.now(), o.expiresAt)}
          </span>
        ) : (
          <span className="text-bone-faint">Never</span>
        ),
    },
    {
      id: 'act',
      header: '',
      align: 'right',
      width: '120px',
      cell: (o) =>
        me && o.bidder === me ? (
          <Button
            size="sm"
            variant="ghost"
            loading={busy && cancelling === o.id}
            onClick={() => void cancel(o)}
          >
            Cancel
          </Button>
        ) : me && canAccept(o) ? (
          <Button size="sm" variant="sell" onClick={() => setAccepting(o)}>
            Accept
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <DataTable
        label={label}
        columns={columns}
        rows={offers}
        rowKey={(o) => String(o.id)}
        loading={loading}
        error={error ? 'Could not load offers' : undefined}
        onRetry={onRetry}
        manualSort
        height={480}
        empty={<EmptyState compact phrase="No offers on the table." hint={emptyHint} />}
      />
      <AcceptOfferDialog
        open={accepting !== null}
        onClose={() => setAccepting(null)}
        offer={accepting}
        royaltyBps={accepting ? royaltyOf(accepting) : 0}
        presetId={presetId}
      />
    </>
  );
}
