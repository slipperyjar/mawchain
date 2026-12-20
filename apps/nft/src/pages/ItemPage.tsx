/**
 * `/c/$addr/$id` (P15 §1): art, name, owner, traits with rarity, rank, the listing with Buy and
 * Add to cart, list / edit / cancel for the owner, offers (make, accept, cancel), the item's
 * history and more from the collection. Metadata text is untrusted: cleaned, text only.
 */
import { DENOM } from '@degen/config';
import { useDegen, useNftCollection, useWallet } from '@degen/react';
import { addressKind, ApiError, msgs } from '@degen/sdk';
import type { NftCollection, NftItem } from '@degen/types';
import {
  Badge,
  Button,
  ErrorState,
  MonoValue,
  GlassCard,
  SectionHead,
  Skeleton,
  cleanText,
  formatPct,
} from '@degen/ui';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { ShoppingCart } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ActivityTab } from '../components/collection/ActivityTab';
import { AcceptOfferDialog } from '../components/dialogs/AcceptOfferDialog';
import { ListDialog } from '../components/dialogs/ListDialog';
import { OfferDialog } from '../components/dialogs/OfferDialog';
import { ItemCard, RankPlate } from '../components/ItemCard';
import { itemLabel, NftImage } from '../components/NftImage';
import { OffersList } from '../components/OffersList';
import { ProfileLink } from '../components/ProfileLink';
import { nftKeys } from '../hooks/keys';
import { useMarketFeeBps } from '../hooks/useChainParams';
import { useCheckout } from '../hooks/useCheckout';
import { useTxAction } from '../hooks/useTxAction';
import { toCartLine } from '../lib/cart';
import { errorLine } from '../lib/errors';
import { settle } from '../lib/fees';
import { fmtDegen } from '../lib/money';
import { useCart } from '../state/cart';
import { useUi } from '../state/ui';
import { NotFoundPage } from './NotFoundPage';

export function ItemPage() {
  const { addr, id } = useParams({ from: '/c/$addr/$id' });
  if (addressKind(addr) !== 'ta' || !/^[1-9]\d{0,19}$/.test(id))
    return <NotFoundPage what="item" />;
  return <Item addr={addr} id={id} />;
}

function PriceBox({ item, c }: { item: NftItem; c: NftCollection }) {
  const wallet = useWallet();
  const me = wallet.address;
  const feeBps = useMarketFeeBps();
  const openCart = useUi((s) => s.setCartOpen);
  const inCart = useCart((s) => s.lines.some((l) => l.listingId === item.listing?.id));
  const toggle = useCart((s) => s.toggle);
  const { checkout, busy } = useCheckout();
  const { run, busy: txBusy } = useTxAction();
  const [listOpen, setListOpen] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mine = !!me && (item.owner === me || item.listing?.seller === me);
  const line = toCartLine(item, c);
  const split =
    item.listing && feeBps !== null
      ? settle(BigInt(item.listing.price), c.royaltyBps, feeBps)
      : null;

  const buy = async () => {
    if (!line) return;
    setError(null);
    setNotice(null);
    try {
      const r = await checkout([line]);
      if (r.status === 'rebuilt') {
        const re = r.rebuild.repriced[0];
        setNotice(
          re
            ? `The price changed to ${fmtDegen(re.to)} ${DENOM.display}. Refresh and buy again.`
            : r.rebuild.dropped[0]?.reason === 'own'
              ? 'This is your own listing.'
              : 'This listing is gone: sold, cancelled or expired.',
        );
      }
    } catch (e) {
      setError(errorLine(e));
    }
  };

  const cancel = async () => {
    if (!me || !item.listing) return;
    setError(null);
    try {
      await run(
        [msgs.nftmarket.cancelListing({ seller: me, listingId: String(item.listing.id) })],
        {
          description: `Cancelling the listing of ${itemLabel(item.id)}`,
          collection: c.address,
          invalidate: [nftKeys.item(c.address, item.id)],
        },
      );
    } catch (e) {
      setError(errorLine(e));
    }
  };

  return (
    <GlassCard marking={item.listing ? 'Listed' : 'Not listed'} strong>
      <div className="grid gap-3">
        {item.listing ? (
          <div className="grid gap-1">
            <span className="text-13 text-bone-faint">Price</span>
            <MonoValue className="text-28 text-bone">
              {fmtDegen(item.listing.price)}{' '}
              <span className="text-16 text-bone-faint">{DENOM.display}</span>
            </MonoValue>
            {item.listing.expiresAt && (
              <span className="text-12 text-bone-faint">
                Listing ends {new Date(item.listing.expiresAt).toLocaleString()}
              </span>
            )}
          </div>
        ) : (
          <p className="m-0 text-14 text-bone-dim">
            {item.lastSale ? (
              <>
                Last sale <span className="font-mono text-bone">{fmtDegen(item.lastSale)}</span>{' '}
                {DENOM.display}
              </>
            ) : (
              'Never sold.'
            )}
          </p>
        )}
        {!c.transferable && (
          <p className="m-0 text-13 text-bone-faint">
            Soulbound: this item cannot be sold or transferred.
          </p>
        )}
        {c.transferable && !mine && line && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="buy"
              size="lg"
              className="flex-1"
              loading={busy}
              onClick={() => void buy()}
            >
              Buy
            </Button>
            <Button
              variant={inCart ? 'primary' : 'secondary'}
              size="lg"
              icon={<ShoppingCart size={16} />}
              aria-pressed={inCart}
              onClick={() => {
                if (toggle(line)) openCart(true);
              }}
            >
              {inCart ? 'In cart' : 'Add to cart'}
            </Button>
          </div>
        )}
        {c.transferable && mine && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="lg"
              className="flex-1"
              onClick={() => setListOpen(true)}
            >
              {item.listing ? 'Edit price' : 'List'}
            </Button>
            {item.listing && (
              <Button variant="ghost" size="lg" loading={txBusy} onClick={() => void cancel()}>
                Cancel listing
              </Button>
            )}
          </div>
        )}
        {c.transferable && !mine && (
          <Button variant="secondary" onClick={() => setOfferOpen(true)}>
            Make offer
          </Button>
        )}
        {item.bestOffer && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-14">
            <span className="text-bone-dim">
              Best offer{' '}
              <span className="font-mono text-bone">{fmtDegen(item.bestOffer.pricePerItem)}</span>{' '}
              {DENOM.display}
              {item.bestOffer.kind === 'collection' && (
                <span className="text-bone-faint"> (collection)</span>
              )}
            </span>
            {mine && item.bestOffer.bidder !== me && (
              <Button size="sm" variant="sell" onClick={() => setAcceptOpen(true)}>
                Accept
              </Button>
            )}
          </div>
        )}
        {split && !mine && (
          <p className="m-0 text-12 text-bone-faint">
            Of the price: royalty {fmtDegen(split.royalty)}, market fee {fmtDegen(split.fee)},
            seller gets {fmtDegen(split.seller)}. Network fee is extra.
          </p>
        )}
        {notice && (
          <p role="status" className="nft-note nft-note--wait m-0 text-13 text-bone">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="m-0 text-13 text-down">
            {error}
          </p>
        )}
      </div>
      <ListDialog
        open={listOpen}
        onClose={() => setListOpen(false)}
        targets={[
          {
            collection: c.address,
            id: item.id,
            name: item.name,
            image: item.image,
            royaltyBps: c.royaltyBps,
            listingId: item.listing?.id ?? null,
            hints: {
              floor: c.stats.floor,
              lastSale: item.lastSale,
              bestOffer: item.bestOffer?.pricePerItem ?? null,
            },
          },
        ]}
      />
      <OfferDialog
        open={offerOpen}
        onClose={() => setOfferOpen(false)}
        target={{
          kind: 'item',
          collection: c.address,
          collectionName: c.name,
          id: item.id,
          name: item.name,
        }}
        hints={{ floor: c.stats.floor, bestOffer: item.bestOffer?.pricePerItem ?? null }}
      />
      <AcceptOfferDialog
        open={acceptOpen}
        onClose={() => setAcceptOpen(false)}
        offer={item.bestOffer}
        royaltyBps={c.royaltyBps}
        presetId={item.id}
      />
    </GlassCard>
  );
}

function Item({ addr, id }: { addr: string; id: string }) {
  const { api } = useDegen();
  const wallet = useWallet();
  const me = wallet.address;
  const { collection: c } = useNftCollection(addr);
  const q = useQuery({
    queryKey: nftKeys.item(addr, id),
    queryFn: ({ signal }) => api.nftItem(addr, id, signal),
    refetchInterval: 20_000,
  });
  const traits = useQuery({
    queryKey: nftKeys.traits(addr),
    queryFn: ({ signal }) => api.nftTraits(addr, signal),
    staleTime: 60_000,
  });
  const offers = useQuery({
    queryKey: nftKeys.offers(addr),
    queryFn: ({ signal }) => api.nftOffers(addr, signal),
    refetchInterval: 30_000,
  });
  const more = useQuery({
    queryKey: [...nftKeys.itemsOf(addr), 'more'],
    queryFn: ({ signal }) =>
      api.nftItems(addr, { listed: true, sort: 'price_asc', limit: 9 }, signal),
    staleTime: 30_000,
  });
  const floorOf = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const t of traits.data ?? [])
      for (const v of t.values) m.set(`${t.trait_type}\u0000${v.value}`, v.floor);
    return m;
  }, [traits.data]);

  if (q.isError && q.error instanceof ApiError && q.error.status === 404)
    return <NotFoundPage what="item" />;
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} className="m-6" />;
  const item = q.data;
  if (!item || !c)
    return (
      <div className="nft-page max-w-[1200px] md:grid-cols-2">
        <Skeleton height={460} />
        <Skeleton height={460} />
      </div>
    );
  const name = cleanText(item.name, 64) || itemLabel(item.id);
  const mine = !!me && (item.owner === me || item.listing?.seller === me);
  const itemOffers = (offers.data ?? []).filter(
    (o) => o.kind === 'collection' || o.nftId === item.id,
  );

  return (
    <div className="nft-page max-w-[1200px]">
      <div className="grid gap-gap-lg md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <NftImage
          src={item.image}
          id={item.id}
          alt={name}
          loading="eager"
          unrevealed={!c.revealed}
          className="nft-frame self-start md:sticky md:top-[calc(var(--testnet-bar-h)+var(--topbar-h)+16px)]"
        />
        <div className="grid content-start gap-4">
          <header className="grid gap-2">
            <a
              href={`/c/${c.address}`}
              className="flex min-w-0 items-center gap-2 text-14 font-medium text-bone-dim no-underline hover:text-bone"
            >
              <span className="truncate">{cleanText(c.name, 64)}</span>
              {c.verified && <Badge kind="VERIFIED" />}
            </a>
            <h1 className="nft-title break-words">{name}</h1>
            <div className="flex flex-wrap items-center gap-2">
              <span className="nft-pill">{itemLabel(item.id)}</span>
              <RankPlate rank={item.rarityRank} of={c.minted} />
            </div>
            <span className="text-13 text-bone-faint">
              Owned by <ProfileLink address={item.owner} name={item.ownerName} />
              {mine && ' (you)'}
            </span>
          </header>
          <PriceBox item={item} c={c} />
          <GlassCard
            title="Traits"
            marking={item.attributes.length === 1 ? '1 trait' : `${item.attributes.length} traits`}
          >
            {item.attributes.length === 0 ? (
              <p className="m-0 text-13 text-bone-faint">
                {c.revealed ? 'No traits in the metadata.' : 'Traits appear after the reveal.'}
              </p>
            ) : (
              <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3">
                {item.attributes.map((a) => {
                  const floor = floorOf.get(`${a.trait_type}\u0000${a.value}`) ?? null;
                  return (
                    <li key={a.trait_type} className="nft-line grid gap-0.5 px-3 py-2">
                      <span className="truncate text-12 text-bone-faint">
                        {cleanText(a.trait_type, 64)}
                      </span>
                      <span className="truncate text-14 text-bone">{cleanText(a.value, 64)}</span>
                      <span className="font-mono text-12 text-bone-faint">
                        {formatPct(a.pct)} have this
                        {floor && <> · floor {fmtDegen(floor)}</>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </GlassCard>
        </div>
      </div>

      <section className="grid gap-3" aria-labelledby="item-offers">
        <SectionHead id="item-offers" mark="Bids" title="Offers" className="nft-sh--sm" />
        <OffersList
          label="Offers on this item"
          offers={itemOffers}
          loading={offers.isLoading}
          error={offers.isError}
          onRetry={() => void offers.refetch()}
          royaltyOf={() => c.royaltyBps}
          canAccept={(o) => mine && o.bidder !== me}
          presetId={item.id}
        />
      </section>

      <section className="grid gap-3" aria-labelledby="item-history">
        <SectionHead id="item-history" mark="Activity" title="History" className="nft-sh--sm" />
        <ActivityTab address={c.address} nftId={item.id} />
      </section>

      {(more.data?.items.filter((x) => x.id !== item.id).length ?? 0) > 0 && (
        <section className="grid gap-3" aria-labelledby="item-more">
          <SectionHead
            id="item-more"
            mark="Collection"
            title={`More from ${cleanText(c.name, 40)}`}
            className="nft-sh--sm"
          />
          <div className="grid grid-cols-2 gap-gap md:grid-cols-4">
            {more.data?.items
              .filter((x) => x.id !== item.id)
              .slice(0, 8)
              .map((x) => (
                <ItemCard key={x.id} item={x} collection={c} me={me} />
              ))}
          </div>
        </section>
      )}
    </div>
  );
}
