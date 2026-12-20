/**
 * Hub chrome: the shared AppShell (03 §8) with the network pill, ⌘K search, the wallet button and
 * the connect modal. Wallet code loads on demand (data/wallet.ts).
 */
import { useQuery } from '@tanstack/react-query';
import { BRAND } from '@degen/config';
import { WalletError } from '@degen/sdk/core';
import {
  AppShell,
  ConnectWalletModal,
  WalletButton,
  WalletRestoring,
  links,
  type MobileTab,
  type WalletId,
} from '@degen/ui';
import { Activity, BookOpen, Compass, Rocket } from 'lucide-react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useHub } from '../data/hub-context.tsx';
import { useNetworkState } from '../data/network.ts';
import {
  HubWallet,
  useAutoReconnect,
  useHubWalletState,
  type HubWalletState,
} from '../data/wallet.ts';

interface WalletCtx {
  wallet: HubWallet;
  state: HubWalletState;
  openConnect: () => void;
}

const WalletContext = createContext<WalletCtx | null>(null);

export function useHubWallet(): WalletCtx {
  const v = useContext(WalletContext);
  if (!v) throw new Error('useHubWallet must be used inside <HubShell>');
  return v;
}

export type HubPage = 'home' | 'status' | 'brand';

function tabs(page: HubPage): MobileTab[] {
  const s = 16;
  return [
    {
      href: '/',
      label: 'Home',
      icon: <Compass size={s} strokeWidth={1.5} />,
      active: page === 'home',
    },
    { href: '/#get-started', label: 'Get started', icon: <Rocket size={s} strokeWidth={1.5} /> },
    {
      href: '/status/',
      label: 'Status',
      icon: <Activity size={s} strokeWidth={1.5} />,
      active: page === 'status',
    },
    { href: links().docs(), label: 'Docs', icon: <BookOpen size={s} strokeWidth={1.5} /> },
  ];
}

function errorText(e: unknown): string {
  if (e instanceof WalletError && e.code === 'NOT_INSTALLED') return e.message;
  if (e instanceof Error)
    return e.message.replace(/^.*?did not connect: /, '') || 'Connection failed';
  return 'Connection failed';
}

export interface HubShellProps {
  page: HubPage;
  children: ReactNode;
  /** injected in tests */
  wallet?: HubWallet;
}

export function HubShell({ page, children, wallet: injected }: HubShellProps) {
  const { network, api } = useHub();
  const net = useNetworkState();
  const [wallet] = useState(() => injected ?? new HubWallet(network));
  const state = useHubWalletState(wallet);
  useAutoReconnect(wallet);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<WalletId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const balance = useQuery({
    queryKey: ['hub', 'native', state.address],
    enabled: state.address !== null,
    queryFn: ({ signal }) => api.portfolio(state.address as string, signal),
    refetchInterval: 15_000,
    select: (p) => p.native,
  });

  const onSelect = async (id: WalletId) => {
    setPending(id);
    setError(null);
    try {
      await wallet.connect(id);
      setOpen(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(null);
    }
  };

  const walletNode =
    state.status === 'connecting' && !open ? (
      <WalletRestoring />
    ) : (
      <WalletButton
        account={state.address ? { address: state.address, name: state.name } : null}
        balance={balance.data ?? null}
        onConnect={() => setOpen(true)}
        onDisconnect={() => void wallet.disconnect()}
      />
    );

  return (
    <WalletContext.Provider value={{ wallet, state, openConnect: () => setOpen(true) }}>
      <AppShell
        app="hub"
        network={{ chainId: net.chainId, height: net.height, status: net.status }}
        wallet={walletNode}
        search={(q, signal) => api.search(q, signal)}
        tabs={tabs(page)}
        density="comfort"
        nav={
          <>
            <a href="/#arsenal" className="hub-nav__link">
              Arsenal
            </a>
            <a href="/#network" className="hub-nav__link">
              Network
            </a>
            <a
              href="/status/"
              className="hub-nav__link"
              aria-current={page === 'status' ? 'page' : undefined}
            >
              Status
            </a>
            <a href={links().docs()} className="hub-nav__link">
              Docs
            </a>
          </>
        }
        footerExtra={
          <p className="hub-footer-extra">
            <a href="/brand/">Brand kit</a>
            <span aria-hidden> · </span>
            <a href="/brand-kit.zip" download>
              Download {BRAND.short} brand kit (.zip)
            </a>
          </p>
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
    </WalletContext.Provider>
  );
}
