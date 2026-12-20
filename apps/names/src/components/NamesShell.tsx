/**
 * Names chrome: the shared AppShell (03 §8) with the network pill, ⌘K search, the wallet button and
 * the connect modal, all driven by @degen/react.
 */
import { useDegen, useNetworkStatus, useWallet } from '@degen/react';
import type { SocketStatus } from '@degen/sdk/core';
import {
  AppShell,
  ConnectWalletModal,
  WalletButton,
  WalletRestoring,
  links,
  type LiveStatus,
  type MobileTab,
  type WalletId,
} from '@degen/ui';
import { Link, useRouterState } from '@tanstack/react-router';
import { BookOpen, Search, Tag } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

interface ConnectCtx {
  openConnect: () => void;
}
const ConnectContext = createContext<ConnectCtx>({ openConnect: () => undefined });
export const useConnect = () => useContext(ConnectContext);

function liveStatus(s: SocketStatus, hasData: boolean): LiveStatus {
  if (s === 'open') return 'live';
  if (s === 'reconnecting' || s === 'connecting') return hasData ? 'reconnecting' : 'offline';
  return hasData ? 'live' : 'offline';
}

function useSocketStatus(): SocketStatus {
  const { ws } = useDegen();
  return useSyncExternalStore(
    (cb) => ws.onStatus(cb),
    () => ws.status,
    () => 'idle',
  );
}

function tabs(path: string): MobileTab[] {
  const s = 16;
  return [
    {
      href: '/',
      label: 'Search',
      icon: <Search size={s} strokeWidth={1.5} />,
      active: path === '/',
    },
    {
      href: '/my',
      label: 'My names',
      icon: <Tag size={s} strokeWidth={1.5} />,
      active: path === '/my',
    },
    {
      href: links().docs('products/names/'),
      label: 'Docs',
      icon: <BookOpen size={s} strokeWidth={1.5} />,
    },
  ];
}

export function NamesShell({ children }: { children: ReactNode }) {
  const { network, api } = useDegen();
  const net = useNetworkStatus();
  const socket = useSocketStatus();
  const wallet = useWallet();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<WalletId | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (wallet.status === 'connected') setOpen(false);
  }, [wallet.status]);

  const onSelect = async (id: WalletId) => {
    setPending(id);
    setError(null);
    try {
      await wallet.connect(id);
      setOpen(false);
    } catch (e) {
      setError(
        e instanceof Error ? e.message.replace(/^.*?did not connect: /, '') : 'Connection failed',
      );
    } finally {
      setPending(null);
    }
  };

  const walletNode =
    wallet.status === 'connecting' && !open ? (
      <WalletRestoring />
    ) : (
      <WalletButton
        account={wallet.address ? { address: wallet.address, name: wallet.name } : null}
        balance={wallet.balance}
        onConnect={() => setOpen(true)}
        onDisconnect={() => void wallet.disconnect()}
      />
    );

  return (
    <ConnectContext.Provider value={{ openConnect: () => setOpen(true) }}>
      <AppShell
        app="names"
        network={{
          chainId: net.status?.chainId ?? network.chainId,
          height: net.status?.height ?? null,
          status: liveStatus(socket, net.status !== null),
        }}
        wallet={walletNode}
        search={(q, signal) => api.search(q, signal)}
        tabs={tabs(path)}
        density="comfort"
        nav={
          <>
            <Link to="/" className="nm-nav__link" activeOptions={{ exact: true }}>
              Search
            </Link>
            <Link to="/my" className="nm-nav__link">
              My names
            </Link>
            <a href={links().docs('products/names/')} className="nm-nav__link">
              Docs
            </a>
          </>
        }
      >
        {children}
      </AppShell>
      <ConnectWalletModal
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
        }}
        onSelect={(id) => void onSelect(id)}
        connecting={pending}
        error={error}
      />
    </ConnectContext.Provider>
  );
}
