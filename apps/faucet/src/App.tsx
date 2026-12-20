/**
 * Faucet chrome and providers: the shared AppShell (TESTNET strip, top bar, wallet button, footer)
 * with the connect modal, the SDK stack (`DegenProvider`; the app sends no txs, it only signs the
 * ADR-036 sign-in) and the faucet client.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { CHAIN, getEnv } from '@degen/config';
import {
  DegenProvider,
  useDegen,
  useNetworkStatus,
  useWallet,
  type DegenProviderProps,
} from '@degen/react';
import type { DegenFaucet, SocketStatus, WalletKind } from '@degen/sdk';
import {
  AppShell,
  ConnectWalletModal,
  WalletButton,
  type LiveStatus,
  type WalletId,
} from '@degen/ui';
import { FaucetPage } from './FaucetPage';
import { appFaucet, appNetwork } from './lib/clients';
import { FaucetContext } from './lib/hooks';
import { errorText } from './lib/errors';

const ConnectContext = createContext<() => void>(() => undefined);

/** Opens the wallet picker (top bar and the step 1 button share it). */
export const useOpenConnect = () => useContext(ConnectContext);

function useSocketStatus(): SocketStatus {
  const { ws } = useDegen();
  return useSyncExternalStore(
    useCallback((cb) => ws.onStatus(cb), [ws]),
    () => ws.status,
    () => ws.status,
  );
}

/** The socket when it is up; otherwise the last REST status read (the page polls it). */
function liveStatus(s: SocketStatus, restOk: boolean): LiveStatus {
  if (s === 'open') return 'live';
  if (s === 'reconnecting' || s === 'connecting') return 'reconnecting';
  return restOk ? 'live' : 'offline';
}

function FaucetShell({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const { status, isError } = useNetworkStatus();
  const socket = useSocketStatus();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (wallet.status === 'connected') setOpen(false);
  }, [wallet.status]);

  const openConnect = useCallback(() => {
    setError(null);
    setOpen(true);
  }, []);

  const connect = useCallback(
    async (id: WalletId) => {
      setError(null);
      try {
        await wallet.connect(id as WalletKind);
      } catch (e) {
        setError(errorText(e));
      }
    },
    [wallet],
  );

  return (
    <ConnectContext.Provider value={openConnect}>
      <AppShell
        app="faucet"
        network={{
          chainId: status?.chainId ?? CHAIN.chainIds[getEnv()],
          height: status?.height ?? null,
          status: liveStatus(socket, !!status && !isError),
        }}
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
        {children}
        <ConnectWalletModal
          open={open}
          onClose={() => setOpen(false)}
          onSelect={(id) => void connect(id)}
          connecting={
            wallet.status === 'connecting' ? ((wallet.kind as WalletId | null) ?? null) : null
          }
          error={error}
        />
      </AppShell>
    </ConnectContext.Provider>
  );
}

export interface FaucetAppProps {
  /** Pre-built SDK clients and faucet client (tests). */
  clients?: Pick<DegenProviderProps, 'api' | 'client' | 'ws' | 'queryClient' | 'signer'> & {
    faucet: DegenFaucet;
  };
  /** `location.search` at load (tests). */
  search?: string;
}

export function FaucetApp({ clients, search }: FaucetAppProps) {
  const network = useMemo(() => (clients ? undefined : appNetwork()), [clients]);
  const faucet = useMemo(() => clients?.faucet ?? appFaucet(), [clients]);
  return (
    <DegenProvider network={network} {...clients} appId="faucet" autoConnect>
      <FaucetContext.Provider value={faucet}>
        <FaucetShell>
          <FaucetPage search={search ?? window.location.search} />
        </FaucetShell>
      </FaucetContext.Provider>
    </DegenProvider>
  );
}
