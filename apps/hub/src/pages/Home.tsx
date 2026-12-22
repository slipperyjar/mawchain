/** The hub landing page (P16 §1): hero → apps → get started → live feed → network → campaign. */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useHub } from '../data/hub-context.tsx';
import { useNetworkState } from '../data/network.ts';
import { countNewTokens, countNftSales, sumPoolVolume } from '../data/stats.ts';
import { Apps } from '../sections/Apps.tsx';
import { Campaign } from '../sections/Campaign.tsx';
import { GetStarted } from '../sections/GetStarted.tsx';
import { Hero } from '../sections/Hero.tsx';
import { LiveFeed } from '../sections/LiveFeed.tsx';
import { Network } from '../sections/Network.tsx';
import { HubShell } from '../shell/HubShell.tsx';

function useHubStats() {
  const { api } = useHub();
  const opts = { refetchInterval: 60_000, staleTime: 30_000 } as const;
  const coins = useQuery({
    queryKey: ['hub', 'coins24h'],
    queryFn: ({ signal }) => countNewTokens(api, Date.now(), signal),
    ...opts,
  });
  const volume = useQuery({
    queryKey: ['hub', 'volume24h'],
    queryFn: ({ signal }) => sumPoolVolume(api, signal),
    ...opts,
  });
  const sales = useQuery({
    queryKey: ['hub', 'sales24h'],
    queryFn: ({ signal }) => countNftSales(api, signal),
    ...opts,
  });
  return { coins: coins.data ?? null, volume: volume.data ?? null, sales: sales.data ?? null };
}

function HomeContent() {
  const net = useNetworkState();
  const stats = useHubStats();
  // Stable props: a new block re-renders the hero and the network card, not every section.
  const apps = useMemo(
    () => ({
      coins24h: stats.coins,
      volume24h: stats.volume,
      sales24h: stats.sales,
      height: net.height,
    }),
    [stats.coins, stats.volume, stats.sales, net.height],
  );
  return (
    <>
      <Hero status={net.data} live={net.status} tokens24h={stats.coins} />
      <Apps live={apps} />
      <GetStarted />
      <LiveFeed live={net.status} />
      <Network status={net.data} />
      <Campaign />
    </>
  );
}

export function Home() {
  return (
    <HubShell page="home">
      <HomeContent />
    </HubShell>
  );
}
