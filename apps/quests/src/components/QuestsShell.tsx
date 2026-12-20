/**
 * Quests chrome: the shared AppShell (03 §8: TESTNET strip, top bar, app switcher, network status,
 * wallet button, mobile tab bar, footer) with the connect modal, all driven by @degen/react.
 */
import { useDegen, useNetworkStatus, useWallet } from '@degen/react';
import type { SocketStatus, WalletKind } from '@degen/sdk';
import {
  AppShell,
  ConnectWalletModal,
  WalletButton,
  WalletRestoring,
  type LiveStatus,
  type MobileTab,
  type WalletId,
} from '@degen/ui';
import { Link, useRouterState } from '@tanstack/react-router';
import { Award, ListChecks, Trophy, UserPlus } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { errorText } from '../lib/words.ts';

const ConnectContext = createContext<() => void>(() => undefined);

/** Opens the wallet picker (top bar and the sign-in gate share it). */
export const useOpenConnect = () => useContext(ConnectContext);

function useSocketStatus(): SocketStatus {
  const { ws } = useDegen();
  return useSyncExternalStore(
    useCallback((cb) => ws.onStatus(cb), [ws]),
    () => ws.status,
    () => ws.status,
  );
}

function liveStatus(s: SocketStatus, restOk: boolean): LiveStatus {
  if (s === 'open') return 'live';
  if (s === 'reconnecting' || s === 'connecting') return 'reconnecting';
  return restOk ? 'live' : 'offline';
}

export const NAV = [
  { to: '/', label: 'Quests' },
  { to: '/leaderboard', label: 'Leaderboard' },
  { to: '/referrals', label: 'Referrals' },
  { to: '/badges', label: 'Badges' },
] as const;

function tabs(path: string): MobileTab[] {
  const icon = { size: 18, strokeWidth: 1.5 } as const;
  const icons = [
    <ListChecks key="q" {...icon} />,
    <Trophy key="l" {...icon} />,
    <UserPlus key="r" {...icon} />,
    <Award key="b" {...icon} />,
  ];
  return NAV.map((n, i) => ({
    href: n.to,
    label: n.label,
    icon: icons[i],
    active: n.to === '/' ? path === '/' : path.startsWith(n.to),
  }));
}

export function QuestsShell({ children }: { children: ReactNode }) {
  const { network } = useDegen();
  const wallet = useWallet();
  const net = useNetworkStatus();
  const socket = useSocketStatus();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (wallet.status === 'connected') setOpen(false);
  }, [wallet.status]);

  const openConnect = useCallback(() => {
    setError(null);
    setOpen(true);
  }, []);

  const connect = async (id: WalletId) => {
    setError(null);
    try {
      await wallet.connect(id as WalletKind);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const walletNode =
    wallet.status === 'connecting' && !open ? (
      <WalletRestoring />
    ) : (
      <WalletButton
        account={wallet.account ? { address: wallet.account.address, name: wallet.name } : null}
        balance={wallet.balance}
        connecting={wallet.status === 'connecting'}
        onConnect={openConnect}
        onDisconnect={() => void wallet.disconnect()}
      />
    );

  return (
    <ConnectContext.Provider value={openConnect}>
      <AppShell
        app="quests"
        network={{
          chainId: net.status?.chainId ?? network.chainId,
          height: net.status?.height ?? null,
          status: liveStatus(socket, !!net.status && !net.isError),
        }}
        wallet={walletNode}
        tabs={tabs(path)}
        density="comfort"
        nav={NAV.map((n) => (
          <Link
            key={n.to}
            to={n.to}
            className="qs-nav"
            activeOptions={{ exact: n.to === '/' }}
            activeProps={{ 'aria-current': 'page' }}
          >
            {n.label}
          </Link>
        ))}
        footerExtra={
          <p className="text-12 text-bone-faint">
            Points track testnet participation. They have no promised value and are not a token.
          </p>
        }
      >
        {children}
      </AppShell>
      <ConnectWalletModal
        open={open}
        onClose={() => setOpen(false)}
        onSelect={(id) => void connect(id)}
        connecting={
          wallet.status === 'connecting' ? ((wallet.kind as WalletId | null) ?? null) : null
        }
        error={error}
      />
    </ConnectContext.Provider>
  );
}
