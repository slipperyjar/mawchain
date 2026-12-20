/**
 * Root layout: the shared chrome of @degen/ui (TESTNET strip, top bar with the signal-flare patch,
 * app switcher, ⌘K search, network status, wallet button, mobile tab bar, footer, toasts) and the
 * wallet picker every page can open.
 */
import { BRAND } from '@degen/config';
import { useDegen, useNetworkStatus, useWallet } from '@degen/react';
import { isTA } from '@degen/sdk';
import type { SearchResult } from '@degen/types';
import {
  AppShell,
  ConnectWalletModal,
  WalletButton,
  defaultSearchHref,
  type MobileTab,
  type WalletId,
} from '@degen/ui';
import { Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { Flame, LayoutGrid, Rocket, Sparkles, User } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLinkInterceptor } from '../hooks/useLinkInterceptor';
import { useSocketStatus } from '../hooks/useSocketStatus';
import { errorLine } from '../lib/errors';
import { useUi } from '../state/ui';

const ICON = { size: 20, strokeWidth: 1.5 } as const;

export function Shell() {
  const router = useRouter();
  useLinkInterceptor(router);
  const { api, network } = useDegen();
  const { status } = useNetworkStatus();
  const live = useSocketStatus();
  const wallet = useWallet();
  const { connectOpen, openConnect, closeConnect } = useUi();
  const [connecting, setConnecting] = useState<WalletId | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const location = useRouterState({ select: (s) => s.location });
  const path = location.pathname;
  const tab = (location.search as { tab?: string }).tab;

  useEffect(() => {
    document.title = `${BRAND.short} Pump`;
  }, []);

  const connect = useCallback(
    async (id: WalletId) => {
      setConnecting(id);
      setConnectError(null);
      try {
        await wallet.connect(id);
        closeConnect();
      } catch (e) {
        setConnectError(errorLine(e));
      } finally {
        setConnecting(null);
      }
    },
    [wallet, closeConnect],
  );

  const onSearchSelect = useCallback(
    (r: SearchResult) => {
      if (r.kind === 'token' && isTA(r.id)) {
        void router.navigate({ to: '/t/$ta', params: { ta: r.id } });
        return;
      }
      if (r.kind === 'address') {
        void router.navigate({ to: '/profile/$addr', params: { addr: r.id } });
        return;
      }
      window.location.assign(defaultSearchHref(r));
    },
    [router],
  );

  const me = wallet.address;
  const tabs: MobileTab[] = [
    {
      href: '/',
      label: 'Board',
      icon: <LayoutGrid {...ICON} />,
      active: path === '/' && tab !== 'new',
    },
    {
      href: '/?tab=new',
      label: 'New',
      icon: <Sparkles {...ICON} />,
      active: path === '/' && tab === 'new',
    },
    { href: '/create', label: 'Deploy', icon: <Rocket {...ICON} />, active: path === '/create' },
    me
      ? {
          href: `/profile/${me}`,
          label: 'Profile',
          icon: <User {...ICON} />,
          active: path.startsWith('/profile/'),
        }
      : { href: '#connect', label: 'Connect', icon: <User {...ICON} />, onClick: openConnect },
  ];

  return (
    <AppShell
      app="pump"
      density="comfort"
      network={{ chainId: network.chainId, height: status?.height ?? null, status: live }}
      search={(q, signal) => api.search(q, signal)}
      onSearchSelect={onSearchSelect}
      tabs={tabs}
      nav={
        <>
          <a href="/" aria-current={path === '/' ? 'page' : undefined}>
            <Flame size={14} strokeWidth={1.5} className="mr-1 inline" aria-hidden />
            Board
          </a>
          <a href="/create" aria-current={path === '/create' ? 'page' : undefined}>
            <Rocket size={14} strokeWidth={1.5} className="mr-1 inline" aria-hidden />
            Deploy coin
          </a>
          {me && (
            <a
              href={`/profile/${me}`}
              aria-current={path === `/profile/${me}` ? 'page' : undefined}
            >
              My coins
            </a>
          )}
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
      <Outlet />
      <ConnectWalletModal
        open={connectOpen}
        onClose={() => {
          setConnectError(null);
          closeConnect();
        }}
        onSelect={(id) => void connect(id)}
        connecting={connecting}
        error={connectError}
      />
    </AppShell>
  );
}
