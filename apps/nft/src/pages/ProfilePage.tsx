/**
 * `/u/$addr` (P15 §1): owned NFTs by collection (bulk listing for the owner), listed (Cancel all),
 * offers made and received, NFT activity, created collections. The header shows the `maw1…`
 * address with its emoji form (02 §8.1); `/u/<emoji address>` opens the same page under the
 * canonical `maw1…` URL.
 */
import { useDegen, useName, useWallet } from '@degen/react';
import { addressKind, msgs } from '@degen/sdk';
import type { NftCollection, NftItem } from '@degen/types';
import {
  Button,
  Checkbox,
  CopyButton,
  EmojiAddress,
  EmptyState,
  ErrorState,
  Eyebrow,
  GlassBackdrop,
  Skeleton,
  Tabs,
  cleanText,
  displayName,
  formatCount,
  shortAddress,
  type TabItem,
} from '@degen/ui';
import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityTable } from '../components/ActivityTable';
import { CollectionTile } from '../components/CollectionTile';
import { ListDialog, type ListTarget } from '../components/dialogs/ListDialog';
import { ItemCard } from '../components/ItemCard';
import { OffersList } from '../components/OffersList';
import { nftKeys } from '../hooks/keys';
import { useTxAction } from '../hooks/useTxAction';
import { emojiOf, emojiRouteTarget } from '../lib/accounts';
import type { ProfileTab } from '../router';
import { NotFoundPage } from './NotFoundPage';

export function ProfilePage() {
  const { addr } = useParams({ from: '/u/$addr' });
  const navigate = useNavigate();
  const fromEmoji = useMemo(() => emojiRouteTarget(addr), [addr]);
  useEffect(() => {
    if (fromEmoji) void navigate({ to: '/u/$addr', params: { addr: fromEmoji }, replace: true });
  }, [fromEmoji, navigate]);
  if (fromEmoji) return null;
  if (addressKind(addr) !== 'account') return <NotFoundPage what="profile" />;
  return <Profile addr={addr} />;
}

function useCollections(addresses: string[]) {
  const { api } = useDegen();
  const qs = useQueries({
    queries: addresses.map((a) => ({
      queryKey: ['degen', 'nftCollection', a],
      queryFn: ({ signal }: { signal: AbortSignal }) => api.nftCollection(a, signal),
      staleTime: 60_000,
    })),
  });
  return useMemo(() => {
    const m = new Map<string, NftCollection>();
    qs.forEach((q) => q.data && m.set(q.data.address, q.data));
    return m;
  }, [qs]);
}

function ItemsByCollection({ addr, listed, own }: { addr: string; listed: boolean; own: boolean }) {
  const { api } = useDegen();
  const { run, busy } = useTxAction();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [listOpen, setListOpen] = useState(false);
  const q = useInfiniteQuery({
    queryKey: nftKeys.walletNfts(addr, listed),
    queryFn: ({ pageParam, signal }) =>
      api.walletNfts(addr, { cursor: pageParam, limit: 200, listed }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const groups = useMemo(() => {
    const m = new Map<string, NftItem[]>();
    for (const it of items) m.set(it.collection, [...(m.get(it.collection) ?? []), it]);
    return [...m.entries()];
  }, [items]);
  const colls = useCollections(groups.map(([c]) => c).slice(0, 50));
  const key = (it: NftItem) => `${it.collection}/${it.id}`;

  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (q.isLoading) return <Skeleton height={320} />;
  if (items.length === 0)
    return (
      <EmptyState
        phrase={listed ? 'Nothing listed.' : 'No NFTs here yet.'}
        hint="Mint a drop or buy from a collection."
      />
    );

  const targets: ListTarget[] = items
    .filter((it) => selected.has(key(it)))
    .flatMap((it) => {
      const c = colls.get(it.collection);
      if (!c || !c.transferable) return [];
      return [
        {
          collection: it.collection,
          id: it.id,
          name: it.name,
          image: it.image,
          royaltyBps: c.royaltyBps,
          listingId: it.listing?.id ?? null,
          hints: {
            floor: c.stats.floor,
            lastSale: it.lastSale,
            bestOffer: it.bestOffer?.pricePerItem ?? null,
          },
        },
      ];
    });

  const cancelAll = async () => {
    const listings = items.flatMap((it) => (it.listing ? [it.listing] : []));
    if (!listings.length) return;
    for (let i = 0; i < listings.length; i += 50) {
      const chunk = listings.slice(i, i + 50);
      await run(
        chunk.map((l) => msgs.nftmarket.cancelListing({ seller: addr, listingId: String(l.id) })),
        {
          description: `Cancelling ${chunk.length} listings`,
          invalidate: [nftKeys.wallet(addr)],
        },
      ).catch(() => undefined);
    }
  };

  return (
    <div className="grid gap-4">
      {own && (
        <div className="flex flex-wrap items-center gap-3">
          {!listed && (
            <Button
              variant="primary"
              disabled={targets.length === 0}
              onClick={() => setListOpen(true)}
            >
              {targets.length ? `List ${targets.length} selected` : 'Select items to list'}
            </Button>
          )}
          {selected.size > 0 && (
            <Button variant="ghost" onClick={() => setSelected(new Set())}>
              Clear selection
            </Button>
          )}
          {listed && (
            <Button variant="danger" loading={busy} onClick={() => void cancelAll()}>
              Cancel all listings
            </Button>
          )}
        </div>
      )}
      {groups.map(([caddr, list]) => {
        const c = colls.get(caddr);
        return (
          <section
            key={caddr}
            className="grid gap-2"
            aria-label={c ? cleanText(c.name, 64) : caddr}
          >
            <header className="flex min-w-0 items-baseline justify-between gap-2">
              <a
                href={`/c/${caddr}`}
                className="min-w-0 truncate text-18 font-semibold tracking-tight text-bone no-underline hover:underline"
              >
                {c ? cleanText(c.name, 64) : `${caddr.slice(0, 14)}…`}
              </a>
              <span className="nft-pill">{formatCount(list.length)}</span>
            </header>
            <div className="grid grid-cols-2 gap-gap md:grid-cols-4 lg:grid-cols-5">
              {list.map((it) => (
                <div key={it.id} className="relative">
                  {c && <ItemCard item={it} collection={c} me={own ? addr : null} />}
                  {own && !listed && c?.transferable && (
                    <span className="absolute right-2 top-2 z-20 bg-mud-950/80 px-1">
                      <Checkbox
                        label={<span className="dg-sr-only">Select {it.name}</span>}
                        checked={selected.has(key(it))}
                        onChange={(v) =>
                          setSelected((s) => {
                            const n = new Set(s);
                            if (v) n.add(key(it));
                            else n.delete(key(it));
                            return n;
                          })
                        }
                      />
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {q.hasNextPage && (
        <Button
          variant="secondary"
          loading={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          Load more
        </Button>
      )}
      <ListDialog
        open={listOpen}
        onClose={() => {
          setListOpen(false);
          setSelected(new Set());
        }}
        targets={targets}
      />
    </div>
  );
}

function Offers({ addr, own }: { addr: string; own: boolean }) {
  const { api } = useDegen();
  const { run, busy } = useTxAction();
  const made = useQuery({
    queryKey: nftKeys.walletOffers(addr, 'made'),
    queryFn: ({ signal }) => api.walletNftOffers(addr, 'made', signal),
  });
  const received = useQuery({
    queryKey: nftKeys.walletOffers(addr, 'received'),
    queryFn: ({ signal }) => api.walletNftOffers(addr, 'received', signal),
  });
  const colls = useCollections([
    ...new Set([...(made.data ?? []), ...(received.data ?? [])].map((o) => o.collection)),
  ]);
  const royaltyOf = (o: { collection: string }) => colls.get(o.collection)?.royaltyBps ?? 0;
  const cancelAll = async () => {
    const list = made.data ?? [];
    for (let i = 0; i < list.length; i += 50) {
      const chunk = list.slice(i, i + 50);
      await run(
        chunk.map((o) => msgs.nftmarket.cancelOffer({ bidder: addr, offerId: String(o.id) })),
        { description: `Cancelling ${chunk.length} offers`, invalidate: [nftKeys.wallet(addr)] },
      ).catch(() => undefined);
    }
  };
  return (
    <div className="grid gap-6">
      <section className="grid gap-2">
        <header className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-18 font-semibold text-bone">Offers received</h2>
        </header>
        <OffersList
          label="Offers received"
          offers={received.data}
          loading={received.isLoading}
          error={received.isError}
          onRetry={() => void received.refetch()}
          royaltyOf={royaltyOf}
          canAccept={() => own}
        />
      </section>
      <section className="grid gap-2">
        <header className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-18 font-semibold text-bone">Offers made</h2>
          {own && (made.data?.length ?? 0) > 0 && (
            <Button size="sm" variant="danger" loading={busy} onClick={() => void cancelAll()}>
              Cancel all offers
            </Button>
          )}
        </header>
        <OffersList
          label="Offers made"
          offers={made.data}
          loading={made.isLoading}
          error={made.isError}
          onRetry={() => void made.refetch()}
          royaltyOf={royaltyOf}
          canAccept={() => false}
        />
      </section>
    </div>
  );
}

function Activity({ addr }: { addr: string }) {
  const { api } = useDegen();
  const q = useInfiniteQuery({
    queryKey: nftKeys.walletActivity(addr),
    queryFn: ({ pageParam, signal }) =>
      api.walletNftActivity(addr, { cursor: pageParam, limit: 50 }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.items), [q.data]);
  return (
    <ActivityTable
      rows={rows}
      loading={q.isLoading}
      error={q.isError}
      onRetry={() => void q.refetch()}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      showCollection
    />
  );
}

function Created({ addr }: { addr: string }) {
  const { api } = useDegen();
  const q = useQuery({
    queryKey: nftKeys.created(addr),
    queryFn: ({ signal }) => api.nftCollections({ creator: addr, sort: 'new', limit: 100 }, signal),
  });
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (q.isLoading) return <Skeleton height={260} />;
  if (!q.data?.items.length) return <EmptyState phrase="No collections launched yet." />;
  return (
    <div className="grid grid-cols-2 gap-gap md:grid-cols-3 lg:grid-cols-4">
      {q.data.items.map((c) => (
        <CollectionTile key={c.address} c={c} href={`/c/${c.address}`} />
      ))}
    </div>
  );
}

function Profile({ addr }: { addr: string }) {
  const search = useSearch({ from: '/u/$addr' });
  const navigate = useNavigate({ from: '/u/$addr' });
  const wallet = useWallet();
  const { name } = useName(addr);
  const own = wallet.address === addr;
  const emoji = useMemo(() => emojiOf(addr), [addr]);
  const tab: ProfileTab = search.tab ?? 'owned';
  const items: Array<TabItem<ProfileTab>> = [
    { id: 'owned', label: 'Owned' },
    { id: 'listed', label: 'Listed' },
    { id: 'offers', label: 'Offers' },
    { id: 'activity', label: 'Activity' },
    { id: 'created', label: 'Created' },
  ];
  return (
    <div className="nft-page max-w-[1320px]">
      <header className="nft-glass dg-glass-host grid gap-3 overflow-hidden p-card md:p-6">
        <GlassBackdrop variant="band" />
        <Eyebrow>{own ? 'Your items' : 'Profile'}</Eyebrow>
        <h1 className="nft-title min-w-0 break-words">
          {name ? displayName(name) : shortAddress(addr)}
        </h1>
        <span className="flex min-w-0 items-start gap-2 font-mono text-13 text-bone-dim">
          <span className="min-w-0 break-all">{addr}</span>
          <CopyButton value={addr} label="Copy address" />
        </span>
        {emoji && <EmojiAddress emoji={emoji} display="short" className="text-16" />}
      </header>
      <Tabs
        label="Profile sections"
        items={items}
        value={tab}
        onChange={(t) => void navigate({ search: t === 'owned' ? {} : { tab: t }, replace: true })}
        renderPanel={(t) =>
          t === 'owned' ? (
            <ItemsByCollection addr={addr} listed={false} own={own} />
          ) : t === 'listed' ? (
            <ItemsByCollection addr={addr} listed own={own} />
          ) : t === 'offers' ? (
            <Offers addr={addr} own={own} />
          ) : t === 'activity' ? (
            <Activity addr={addr} />
          ) : (
            <Created addr={addr} />
          )
        }
      />
    </div>
  );
}
