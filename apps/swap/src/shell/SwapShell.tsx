/**
 * App chrome of MAW Swap (03 §8, §11): TESTNET strip, top bar with the swap mark, ⌘K search,
 * network status, wallet button and connect modal, mobile tab bar, footer, toasts. Pages render on
 * a fluted glass stage under the top bar.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { Link, Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { ArrowLeftRight, Layers, PlusSquare, Wallet } from 'lucide-react';
import { BRAND, CHAIN, getEnv } from '@degen/config';
import { useDegen, useNetworkStatus, useWallet } from '@degen/react';
import type { SocketStatus, WalletKind } from '@degen/sdk';
import type { SearchResult } from '@degen/types';
import {
  AppShell,
  ConnectWalletModal,
  GlassBackdrop,
  WalletButton,
  defaultSearchHref,
  type LiveStatus,
  type MobileTab,
  type WalletId,
} from '@degen/ui';
import { humanizeError } from '../lib/errors.ts';
import { closeConnect, openConnect, setConnectError, useConnectModal } from './connect.ts';

const NAV: Array<{ to: string; label: string; icon: ReactNode; match: (p: string) => boolean }> = [
  {
    to: '/',
    label: 'Swap',
    icon: <ArrowLeftRight size={20} strokeWidth={1.5} />,
    match: (p) => p === '/',
  },
  {
    to: '/pools',
    label: 'Pools',
    icon: <Layers size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/pool'),
  },
  {
    to: '/positions',
    label: 'Positions',
    icon: <Wallet size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/positions'),
  },
  {
    to: '/create',
    label: 'Create pool',
    icon: <PlusSquare size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/create'),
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

/** Search hits open here when they belong here: tokens in the swap form, pools on their page. */
export function swapSearchHref(r: SearchResult): string {
  if (r.kind === 'token') return `/?out=${encodeURIComponent(`t/${r.id}`)}`;
  if (r.kind === 'pool') return `/pool/${encodeURIComponent(r.id)}`;
  return defaultSearchHref(r);
}

/**
 * Same-origin links rendered as plain `<a>` by the kit (tab bar, token labels) navigate through
 * the router instead of reloading the page.
 */
function useInternalLinks() {
  const router = useRouter();
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!(a instanceof HTMLAnchorElement) || a.target || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      e.preventDefault();
      void router.history.push(`${url.pathname}${url.search}${url.hash}`);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [router]);
}

/** Tab title per route: "Pools · MAW Swap". */
export function pageTitle(pathname: string): string {
  const app = `${BRAND.short} Swap`;
  const hit = NAV.find((n) => n.to !== '/' && n.match(pathname));
  if (pathname.startsWith('/pool/')) return `Pool · ${app}`;
  return hit ? `${hit.label} · ${app}` : app;
}

export function SwapShell() {
  const { api } = useDegen();
  const wallet = useWallet();
  const { status } = useNetworkStatus();
  const socket = useSocketStatus();
  const modal = useConnectModal();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useCallback((q: string, signal: AbortSignal) => api.search(q, signal), [api]);
  useInternalLinks();

  useEffect(() => {
    document.title = pageTitle(pathname);
  }, [pathname]);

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
      app="swap"
      density={pathname.startsWith('/pools') || pathname === '/positions' ? 'dense' : 'comfort'}
      network={{
        chainId: status?.chainId ?? CHAIN.chainIds[getEnv()],
        height: status?.height ?? null,
        status: liveStatus(socket),
      }}
      search={search}
      searchHref={swapSearchHref}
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
      <div className="swap-stage">
        <div className="swap-stage__glass">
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
