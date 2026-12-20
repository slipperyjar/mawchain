/** Offers of a collection: collection offers and item offers; holders accept, bidders cancel. */
import { useDegen, useWallet } from '@degen/react';
import type { NftCollection } from '@degen/types';
import { Button } from '@degen/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { nftKeys } from '../../hooks/keys';
import { OfferDialog } from '../dialogs/OfferDialog';
import { OffersList } from '../OffersList';

export function OffersTab({ c }: { c: NftCollection }) {
  const { api } = useDegen();
  const wallet = useWallet();
  const me = wallet.address;
  const [open, setOpen] = useState(false);
  const offers = useQuery({
    queryKey: nftKeys.offers(c.address),
    queryFn: ({ signal }) => api.nftOffers(c.address, signal),
    refetchInterval: 30_000,
  });
  const mine = useQuery({
    queryKey: [...nftKeys.walletNfts(me ?? '', false), c.address],
    enabled: !!me,
    queryFn: ({ signal }) =>
      api.walletNfts(me as string, { collection: c.address, limit: 200 }, signal),
  });
  const held = useMemo(() => new Set((mine.data?.items ?? []).map((i) => i.id)), [mine.data]);
  const best = offers.data?.find((o) => o.kind === 'collection')?.pricePerItem ?? null;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-14 text-bone-dim">
          A collection offer buys any item; holders fill it one item at a time.
        </p>
        {c.transferable && (
          <Button variant="primary" onClick={() => setOpen(true)}>
            Make collection offer
          </Button>
        )}
      </div>
      <OffersList
        offers={offers.data}
        loading={offers.isLoading}
        error={offers.isError}
        onRetry={() => void offers.refetch()}
        royaltyOf={() => c.royaltyBps}
        canAccept={(o) =>
          o.bidder !== me &&
          (o.kind === 'collection' ? held.size > 0 : !!o.nftId && held.has(o.nftId))
        }
        emptyHint="Make the first collection offer."
      />
      <OfferDialog
        open={open}
        onClose={() => setOpen(false)}
        target={{ kind: 'collection', collection: c.address, collectionName: c.name }}
        hints={{ floor: c.stats.floor, bestOffer: best }}
      />
    </div>
  );
}
