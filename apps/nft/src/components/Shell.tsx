/**
 * Root layout: the shared chrome of @degen/ui (TESTNET strip, top bar with the Market icon, app
 * switcher, ⌘K search, network status, wallet button, mobile tab bar, footer, toasts), the wallet
 * picker, the cart bar and the cart sheet every page can open.
 */
import { BRAND } from '@degen/config';
import { useDegen, useNetworkStatus, useWallet } from '@degen/react';
import { addressKind } from '@degen/sdk';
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
import { Compass, PackagePlus, ShoppingCart, User } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLinkInterceptor } from '../hooks/useLinkInterceptor';
import { useSocketStatus } from '../hooks/useSocketStatus';
import { errorLine } from '../lib/errors';
import { useCart } from '../state/cart';
import { useUi } from '../state/ui';
import { CartBar, CartSheet } from './Cart';

const ICON = { size: 20, strokeWidth: 1.5 } as const;

export function Shell() {
  const router = useRouter();
  useLinkInterceptor(router);
  const { api, network } = useDegen();
  const { status } = useNetworkStatus();
  const live = useSocketStatus();
  const wallet = useWallet();
  const { connectOpen, openConnect, closeConnect, setCartOpen } = useUi();
  const cartCount = useCart((s) => s.lines.length);
  const [connecting, setConnecting] = useState<WalletId | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const path = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    document.title = `${BRAND.short} Market`;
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
      if (r.kind === 'collection' && addressKind(r.id) === 'ta') {
        void router.navigate({ to: '/c/$addr', params: { addr: r.id } });
        return;
      }
      if (r.kind === 'address' && addressKind(r.id) === 'account') {
        void router.navigate({ to: '/u/$addr', params: { addr: r.id } });
        return;
      }
      window.location.assign(defaultSearchHref(r));
    },
    [router],
  );

  const me = wallet.address;
  const tabs: MobileTab[] = [
    { href: '/', label: 'Explore', icon: <Compass {...ICON} />, active: path === '/' },
    {
      href: '/create',
      label: 'Launch',
      icon: <PackagePlus {...ICON} />,
      active: path === '/create',
    },
    {
      href: '#cart',
      label: cartCount ? `Cart ${cartCount}` : 'Cart',
      icon: <ShoppingCart {...ICON} />,
      active: path === '/cart',
      onClick: () => setCartOpen(true),
    },
    me
      ? {
          href: `/u/${me}`,
          label: 'Profile',
          icon: <User {...ICON} />,
          active: path === `/u/${me}`,
        }
      : { href: '#connect', label: 'Connect', icon: <User {...ICON} />, onClick: openConnect },
  ];

  return (
    <AppShell
      app="nft"
      density="comfort"
      network={{ chainId: network.chainId, height: status?.height ?? null, status: live }}
      search={(q, signal) => api.search(q, signal)}
      onSearchSelect={onSearchSelect}
      tabs={tabs}
      nav={
        <>
          <a href="/" aria-current={path === '/' ? 'page' : undefined}>
            Explore
          </a>
          <a href="/create" aria-current={path === '/create' ? 'page' : undefined}>
            Launch collection
          </a>
          {me && (
            <a href={`/u/${me}`} aria-current={path === `/u/${me}` ? 'page' : undefined}>
              My items
            </a>
          )}
          <a href="/cart" aria-current={path === '/cart' ? 'page' : undefined}>
            Cart{cartCount ? ` (${cartCount})` : ''}
          </a>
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
      <CartBar />
      <CartSheet />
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
