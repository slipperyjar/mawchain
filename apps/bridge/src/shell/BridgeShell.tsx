/**
 * App chrome of MAW Bridge (03 §8, §11): TESTNET strip, top bar with the bridge mark, ⌘K search,
 * network status, the chain wallet button and connect modal, mobile tab bar, footer, toasts.
 * External wallets (EVM, Solana) connect from the form, next to their side. Pages render on a
 * fluted glass stage under the top bar.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { Activity, ArrowLeftRight, History } from 'lucide-react';
import { BRAND, CHAIN, getEnv } from '@degen/config';
import { useDegen, useNetworkStatus, useWallet } from '@degen/react';
import type { SocketStatus, WalletKind } from '@degen/sdk';
import {
  AppShell,
  ConnectWalletModal,
  GlassBackdrop,
  WalletButton,
  type LiveStatus,
  type MobileTab,
  type WalletId,
} from '@degen/ui';
import { startAutoReconnect } from '../hooks/external.ts';
import { watchOtherTabs } from '../hooks/transfers.ts';
import { humanizeError } from '../lib/errors.ts';
import { closeConnect, openConnect, setConnectError, useConnectModal } from './connect.ts';

const NAV: Array<{ to: string; label: string; icon: ReactNode; match: (p: string) => boolean }> = [
  {
    to: '/',
    label: 'Bridge',
    icon: <ArrowLeftRight size={20} strokeWidth={1.5} />,
    match: (p) => p === '/' || p.startsWith('/tx/'),
  },
  {
    to: '/history',
    label: 'History',
    icon: <History size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/history'),
  },
  {
    to: '/status',
    label: 'Status',
    icon: <Activity size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/status'),
  },
];

function useSocketStatus(): SocketStatus {
  const { ws } = useDegen();
  return useSyncExternalStore(
    useCallback((cb) => ws.onStatus(cb), [ws]),
    () => ws.status,
    () => ws.status,
  );
}

const liveStatus = (s: SocketStatus): LiveStatus =>
  s === 'open' ? 'live' : s === 'reconnecting' || s === 'connecting' ? 'reconnecting' : 'offline';

/** Tab title per route: "History · MAW Bridge". */
export function pageTitle(pathname: string): string {
  const app = `${BRAND.short} Bridge`;
  if (pathname.startsWith('/tx/')) return `Transfer · ${app}`;
  const hit = NAV.find((n) => n.to !== '/' && n.match(pathname));
  return hit ? `${hit.label} · ${app}` : app;
}

export function BridgeShell() {
  const { api } = useDegen();
  const wallet = useWallet();
  const { status } = useNetworkStatus();
  const socket = useSocketStatus();
  const modal = useConnectModal();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useCallback((q: string, signal: AbortSignal) => api.search(q, signal), [api]);

  useEffect(() => startAutoReconnect(), []);
  useEffect(() => {
    document.title = pageTitle(pathname);
  }, [pathname]);
  useEffect(() => watchOtherTabs(), []);
  useEffect(() => {
    if (wallet.status === 'connected') closeConnect();
  }, [wallet.status]);

  const connect = useCallback(
    async (id: WalletId) => {
      setConnectError(null);
      try {
        await wallet.connect(id as WalletKind);
      } catch (e) {
        setConnectError(humanizeError(e).title);
      }
    },
    [wallet],
  );

  const tabs: MobileTab[] = useMemo(
    () => NAV.map((n) => ({ href: n.to, label: n.label, icon: n.icon, active: n.match(pathname) })),
    [pathname],
  );

  return (
    <AppShell
      app="bridge"
      density="comfort"
      network={{
        chainId: status?.chainId ?? CHAIN.chainIds[getEnv()],
        height: status?.height ?? null,
        status: liveStatus(socket),
      }}
      search={search}
      tabs={tabs}
      nav={
        <>
          {NAV.map((n) => (
            <Link key={n.to} to={n.to} aria-current={n.match(pathname) ? 'page' : undefined}>
              {n.label}
            </Link>
          ))}
        </>
      }
      wallet={
        <WalletButton
          account={wallet.account ? { address: wallet.account.address, name: wallet.name } : null}
          balance={wallet.balance}
          connecting={wallet.status === 'connecting'}
          onConnect={openConnect}
          onDisconnect={() => void wallet.disconnect()}
        />
      }
    >
      <div className="bridge-stage">
        <div className="bridge-stage__glass">
          <GlassBackdrop variant="page" />
        </div>
        <Outlet />
      </div>
      <ConnectWalletModal
        open={modal.open}
        onClose={closeConnect}
        onSelect={(id) => void connect(id)}
        connecting={
          wallet.status === 'connecting' ? ((wallet.kind as WalletId | null) ?? null) : null
        }
        error={modal.error}
      />
    </AppShell>
  );
}
