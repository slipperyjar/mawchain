/** The hub landing page (P16 §1): boot → hero → arsenal → get started → live feed → network → campaign. */
import { useQuery } from '@tanstack/react-query';
import { BootSequence } from '@degen/ui';
import { useEffect, useMemo, useState } from 'react';
import { useHub } from '../data/hub-context.tsx';
import { useNetworkState } from '../data/network.ts';
import { countNewTokens, countNftSales, sumPoolVolume } from '../data/stats.ts';
import { Arsenal } from '../sections/Arsenal.tsx';
import { Campaign } from '../sections/Campaign.tsx';
import { GetStarted } from '../sections/GetStarted.tsx';
import { Hero } from '../sections/Hero.tsx';
import { LiveFeed } from '../sections/LiveFeed.tsx';
import { Network } from '../sections/Network.tsx';
import { HubShell } from '../shell/HubShell.tsx';

/**
 * Boot only after hydration, docked as a small comms panel instead of a full-screen cover: the
 * prerendered hero stays the first (LCP) paint and stays visible (Speed Index), see DECISIONS P16.
 */
function Boot({ height }: { height: number | null }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? (
    <div className="hub-boot">
      <BootSequence height={height} />
    </div>
  ) : null;
}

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
  const arsenal = useMemo(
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
      <Boot height={net.height} />
      <Hero status={net.data} live={net.status} tokens24h={stats.coins} />
      <Arsenal live={arsenal} />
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
