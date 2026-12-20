/**
 * `/c/$addr` (P15 §1): header with stats, tabs Items / Activity / Analytics / Offers / Mint, and the
 * creator panel for the creator. Tab and filters live in the URL.
 */
import { useNftCollection, useWallet } from '@degen/react';
import { addressKind, ApiError } from '@degen/sdk';
import { Button, ErrorState, Skeleton, Tabs, type TabItem } from '@degen/ui';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { ActivityTab } from '../components/collection/ActivityTab';
import { AnalyticsTab } from '../components/collection/AnalyticsTab';
import { CollectionHeader } from '../components/collection/CollectionHeader';
import { ItemsTab } from '../components/collection/ItemsTab';
import { OffersTab } from '../components/collection/OffersTab';
import { CreatorPanel } from '../components/CreatorPanel';
import { LinkButton } from '../components/LinkButton';
import { MintPanel } from '../components/MintPanel';
import { useChainClock } from '../hooks/useChainClock';
import type { CollectionTab } from '../lib/filters';
import { dropState } from '../lib/phases';
import { NotFoundPage } from './NotFoundPage';

export function CollectionPage() {
  const { addr } = useParams({ from: '/c/$addr' });
  if (addressKind(addr) !== 'ta') return <NotFoundPage what="collection" />;
  return <Collection addr={addr} />;
}

function Collection({ addr }: { addr: string }) {
  const search = useSearch({ from: '/c/$addr' });
  const navigate = useNavigate({ from: '/c/$addr' });
  const wallet = useWallet();
  const { now } = useChainClock();
  const { collection: c, isLoading, isError, error, refetch } = useNftCollection(addr);
  const [creatorOpen, setCreatorOpen] = useState(false);

  if (isError && error instanceof ApiError && error.status === 404)
    return <NotFoundPage what="collection" />;
  if (isError) return <ErrorState onRetry={() => void refetch()} className="m-6" />;
  if (isLoading || !c)
    return (
      <div className="mx-auto grid w-full max-w-[1320px] gap-gap-lg px-4 py-5 md:px-6">
        <Skeleton height={180} />
        <Skeleton height={420} />
      </div>
    );

  const tab: CollectionTab = search.tab ?? 'items';
  const state = dropState(c, now);
  const mintable = state === 'live' || state === 'upcoming';
  const me = wallet.address;
  const items: Array<TabItem<CollectionTab>> = [
    { id: 'items', label: 'Items' },
    { id: 'activity', label: 'Activity' },
    { id: 'analytics', label: 'Analytics' },
    { id: 'offers', label: 'Offers' },
    {
      id: 'mint',
      label: 'Mint',
      badge: state === 'live' ? <span className="text-chem">●</span> : undefined,
    },
  ];

  return (
    <div className="mx-auto grid w-full max-w-[1320px] gap-gap-lg px-4 py-5 md:px-6">
      <CollectionHeader
        c={c}
        actions={
          <>
            {mintable && (
              <LinkButton
                href={`/drops/${c.address}`}
                variant={state === 'live' ? 'primary' : 'secondary'}
              >
                {state === 'live' ? 'Mint' : 'Drop page'}
              </LinkButton>
            )}
            {me === c.creator && (
              <Button
                variant="secondary"
                aria-expanded={creatorOpen}
                onClick={() => setCreatorOpen((v) => !v)}
              >
                {creatorOpen ? 'Hide creator tools' : 'Creator tools'}
              </Button>
            )}
          </>
        }
      />
      {creatorOpen && <CreatorPanel c={c} />}
      <Tabs
        label="Collection sections"
        items={items}
        value={tab}
        onChange={(t) =>
          void navigate({
            search: (prev) => ({ ...prev, tab: t === 'items' ? undefined : t }),
            replace: true,
            resetScroll: false,
          })
        }
        renderPanel={(t) =>
          t === 'items' ? (
            <ItemsTab c={c} search={search} me={me} />
          ) : t === 'activity' ? (
            <ActivityTab address={c.address} />
          ) : t === 'analytics' ? (
            <AnalyticsTab c={c} />
          ) : t === 'offers' ? (
            <OffersTab c={c} />
          ) : (
            <div className="max-w-[640px]">
              <MintPanel c={c} />
            </div>
          )
        }
      />
    </div>
  );
}
