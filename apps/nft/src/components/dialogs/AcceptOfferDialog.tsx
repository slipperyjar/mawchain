/**
 * Accept an offer (P15 §2): an item offer on an NFT the seller holds (MsgAcceptOffer) or a
 * collection offer with an NFT the seller picks (MsgAcceptCollectionOffer). Shows what the seller
 * receives after royalty and market fee, and warns that a listed NFT loses its listing.
 */
import { DENOM } from '@degen/config';
import { useDegen, useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import type { Offer } from '@degen/types';
import { Button, EmptyState, Modal, MonoValue, Skeleton, cleanText, cn } from '@degen/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { nftKeys } from '../../hooks/keys';
import { useMarketFeeBps } from '../../hooks/useChainParams';
import { useTxAction } from '../../hooks/useTxAction';
import { errorLine } from '../../lib/errors';
import { settle } from '../../lib/fees';
import { fmtDegen } from '../../lib/money';
import { itemLabel, NftImage } from '../NftImage';

export function AcceptOfferDialog({
  open,
  onClose,
  offer,
  royaltyBps,
  presetId,
}: {
  open: boolean;
  onClose: () => void;
  offer: Offer | null;
  royaltyBps: number;
  /** the item to sell (item offers, or a collection offer accepted from an item page) */
  presetId?: string;
}) {
  const { api } = useDegen();
  const wallet = useWallet();
  const feeBps = useMarketFeeBps();
  const { run, busy } = useTxAction();
  const me = wallet.address;
  const [pick, setPick] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mine = useQuery({
    queryKey: [...nftKeys.walletNfts(me ?? '', false), offer?.collection ?? ''],
    enabled: open && !!me && !!offer,
    queryFn: ({ signal }) =>
      api.walletNfts(me as string, { collection: offer?.collection, limit: 200 }, signal),
  });

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPick(offer?.kind === 'item' ? offer.nftId : (presetId ?? null));
  }, [open, offer, presetId]);

  if (!offer) return null;
  const items = (mine.data?.items ?? []).filter((it) =>
    offer.kind === 'item' ? it.id === offer.nftId : true,
  );
  const chosen = items.find((it) => it.id === pick) ?? null;
  const split = feeBps !== null ? settle(BigInt(offer.pricePerItem), royaltyBps, feeBps) : null;

  const submit = async () => {
    if (!me || !pick) return;
    setError(null);
    try {
      await run(
        [
          offer.kind === 'item'
            ? msgs.nftmarket.acceptOffer({ seller: me, offerId: String(offer.id) })
            : msgs.nftmarket.acceptCollectionOffer({
                seller: me,
                offerId: String(offer.id),
                nftId: pick,
              }),
        ],
        { description: `Selling ${itemLabel(pick)} to an offer`, collection: offer.collection },
      );
      onClose();
    } catch (e) {
      setError(errorLine(e));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title="Accept offer"
      eyebrow="Sell"
      size="md"
      footer={
        <Button variant="sell" block loading={busy} disabled={!pick} onClick={() => void submit()}>
          {pick ? `Sell ${itemLabel(pick)}` : 'Pick an item'}
        </Button>
      }
    >
      <div className="grid gap-4">
        <div className="nft-line grid gap-1 p-3 text-13">
          <div className="flex justify-between">
            <span className="text-bone-faint">Offer</span>
            <MonoValue className="text-bone">
              {fmtDegen(offer.pricePerItem)} {DENOM.display}
            </MonoValue>
          </div>
          {split && (
            <>
              <div className="flex justify-between">
                <span className="text-bone-faint">Royalty</span>
                <MonoValue className="text-bone-dim">−{fmtDegen(split.royalty)}</MonoValue>
              </div>
              <div className="flex justify-between">
                <span className="text-bone-faint">Market fee</span>
                <MonoValue className="text-bone-dim">−{fmtDegen(split.fee)}</MonoValue>
              </div>
              <div className="flex justify-between border-t border-line pt-1">
                <span className="text-bone">You receive</span>
                <MonoValue className="text-16 text-bone">
                  {fmtDegen(split.seller)} {DENOM.display}
                </MonoValue>
              </div>
            </>
          )}
        </div>
        {mine.isLoading ? (
          <Skeleton height={120} />
        ) : items.length === 0 ? (
          <EmptyState compact phrase="You hold no item this offer can take." />
        ) : (
          <ul
            className="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4"
            aria-label="Your items"
          >
            {items.map((it) => (
              <li key={it.id}>
                <button
                  type="button"
                  aria-pressed={pick === it.id}
                  onClick={() => setPick(it.id)}
                  disabled={offer.kind === 'item'}
                  className={cn(
                    'grid w-full gap-1 rounded-input border p-1 text-left',
                    pick === it.id ? 'border-chem' : 'border-line hover:border-line-strong',
                  )}
                >
                  <NftImage src={it.image} id={it.id} alt="" className="nft-thumb" />
                  <span className="truncate text-12 text-bone">
                    {cleanText(it.name, 32) || itemLabel(it.id)}
                  </span>
                  {it.listing && <span className="nft-pill justify-self-start">Listed</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {chosen?.listing && (
          <p role="alert" className="nft-note nft-note--wait m-0 text-13 text-bone">
            {itemLabel(chosen.id)} is listed at {fmtDegen(chosen.listing.price)} {DENOM.display}.
            Accepting removes that listing.
          </p>
        )}
        {error && (
          <p role="alert" className="m-0 text-13 text-down">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
