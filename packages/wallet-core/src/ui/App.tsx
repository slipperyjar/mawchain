/**
 * `<WalletApp>`: the whole wallet UI over a `WalletBackend`. The web wallet passes the engine and
 * browser history; the extension passes a runtime proxy and hash history (popup, full tab) or the
 * request mode (approval window).
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { QueryClient } from '@tanstack/react-query';
import {
  Link,
  Outlet,
  RouterProvider,
  createBrowserHistory,
  createHashHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useLocation,
  useRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import {
  ArrowLeftRight,
  ArrowUpRight,
  Home as HomeIcon,
  Landmark,
  Lock,
  Maximize2,
  Settings as SettingsIcon,
} from 'lucide-react';
import { BRAND } from '@degen/config';
import { DegenProvider, useDegen, useNetworkStatus } from '@degen/react';
import { getNetwork, type Network } from '@degen/sdk';
import {
  AppShell,
  Badge,
  EmojiAddress,
  ErrorState,
  IconButton,
  Mark,
  MobileTabBar,
  Select,
  Spinner,
  TestnetBar,
  Toaster,
  cleanText,
  setSoundEnabled,
  shortAddress,
  type MobileTab,
} from '@degen/ui';
import type { WalletBackend, WalletView } from '../backend.ts';
import { useEmojiAddress } from './address.tsx';
import { Notice } from './components.tsx';
import { useChainPolling } from './hooks.ts';
import {
  WalletUiProvider,
  errorText,
  useAccount,
  useActivityTouch,
  useBackend,
  useBackendView,
  usePlatform,
  useView,
  useWalletUi,
  type WalletPlatform,
} from './context.tsx';
import { Home } from './screens/home.tsx';
import { Names, Sites } from './screens/names.tsx';
import { BrowserWalletWarning, Onboarding, Unlock, YourAddress } from './screens/onboarding.tsx';
import { RequestQueue } from './screens/requests.tsx';
import { Receive, Send, type SendSearch } from './screens/send.tsx';
import { Settings } from './screens/settings.tsx';
import { Stake } from './screens/stake.tsx';
import { Swap, type SwapSearch } from './screens/swap.tsx';

export type WalletHistory = 'browser' | 'hash' | 'memory';

export interface WalletAppProps {
  backend: WalletBackend;
  platform: WalletPlatform;
  /** `full` = every screen; `requests` = only the request queue (approval window, web popup). */
  mode?: 'full' | 'requests';
  /** `requests` mode: show only this origin's requests (web popup provider). */
  requestOrigin?: string;
  /** `requests` mode: what to show while no request is pending. */
  idle?: ReactNode;
  history?: WalletHistory;
}

// ------------------------------------------------------------------------------------ router

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length <= 512 ? v : undefined;

function buildRouteTree() {
  const root = createRootRoute({ component: Shell });
  const index = createRoute({ getParentRoute: () => root, path: '/', component: Home });
  const send = createRoute({
    getParentRoute: () => root,
    path: '/send',
    component: Send,
    validateSearch: (s: Record<string, unknown>): SendSearch => ({
      to: str(s.to),
      denom: str(s.denom),
      amount: str(s.amount),
    }),
  });
  const receive = createRoute({ getParentRoute: () => root, path: '/receive', component: Receive });
  const swap = createRoute({
    getParentRoute: () => root,
    path: '/swap',
    component: Swap,
    validateSearch: (s: Record<string, unknown>): SwapSearch => ({
      in: str(s.in),
      out: str(s.out),
      amount: str(s.amount),
    }),
  });
  const stake = createRoute({ getParentRoute: () => root, path: '/stake', component: Stake });
  const names = createRoute({ getParentRoute: () => root, path: '/names', component: Names });
  const sites = createRoute({ getParentRoute: () => root, path: '/sites', component: Sites });
  const settings = createRoute({
    getParentRoute: () => root,
    path: '/settings',
    component: Settings,
  });
  const requests = createRoute({
    getParentRoute: () => root,
    path: '/requests',
    component: () => <RequestQueue />,
  });
  return root.addChildren([index, send, receive, swap, stake, names, sites, settings, requests]);
}

export function createWalletRouter(history: RouterHistory) {
  return createRouter({
    routeTree: buildRouteTree(),
    history,
    defaultPreload: false,
    notFoundMode: 'root',
    defaultNotFoundComponent: Home,
  });
}

export type WalletRouter = ReturnType<typeof createWalletRouter>;

declare module '@tanstack/react-router' {
  interface Register {
    router: WalletRouter;
  }
}

function makeHistory(kind: WalletHistory): RouterHistory {
  if (kind === 'hash') return createHashHistory();
  if (kind === 'memory') return createMemoryHistory({ initialEntries: ['/'] });
  return createBrowserHistory();
}

// ------------------------------------------------------------------------------------ app

interface ShellOptions {
  mode: 'full' | 'requests';
  requestOrigin?: string;
  idle?: ReactNode;
}

const ShellOptionsCtx = createContext<ShellOptions>({ mode: 'full' });

export function WalletApp({
  backend,
  platform,
  mode = 'full',
  requestOrigin,
  idle,
  history = 'browser',
}: WalletAppProps) {
  const { view, error } = useBackendView(backend);
  const [router] = useState(() =>
    createWalletRouter(makeHistory(mode === 'requests' ? 'memory' : history)),
  );
  const queryClient = useRef(
    new QueryClient({
      defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } },
    }),
  ).current;
  const shellOptions = useMemo<ShellOptions>(
    () => ({ mode, requestOrigin, idle }),
    [mode, requestOrigin, idle],
  );
  useActivityTouch(backend, view?.status === 'unlocked');

  const network = useNetworkFor(view);
  useEffect(() => {
    if (view) setSoundEnabled(view.settings.sound);
  }, [view?.settings.sound, view]);

  if (error) {
    return (
      <div className="wl-boot">
        <ErrorState
          title="Wallet unavailable"
          message={errorText(error)}
          onRetry={() => location.reload()}
        />
      </div>
    );
  }
  if (!view || !network) {
    return (
      <div className="wl-boot" role="status">
        <Spinner label="Loading wallet" />
      </div>
    );
  }
  return (
    <WalletUiProvider value={{ backend, view, platform }}>
      <DegenProvider
        key={`${network.env}:${network.rest}:${network.api}`}
        network={network}
        appId="wallet"
        queryClient={queryClient}
      >
        <ShellOptionsCtx.Provider value={shellOptions}>
          <RouterProvider router={router} />
        </ShellOptionsCtx.Provider>
        <Toaster />
      </DegenProvider>
    </WalletUiProvider>
  );
}

/** Network object for `@degen/react` from the engine's view (custom node included). */
function useNetworkFor(view: WalletView | null): Network | null {
  const n = view?.network;
  return useMemo(
    () => (n ? getNetwork(n.env, { rest: n.rest, rpc: n.rpc, api: n.api, apiWs: n.apiWs }) : null),
    // Rebuild only when an endpoint changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [n?.env, n?.rest, n?.rpc, n?.api, n?.apiWs],
  );
}

/** Gate: onboarding → unlock → "Your address" → request queue or the routed screens. */
function Shell() {
  const { view, platform } = useWalletUi();
  const opts = useContext(ShellOptionsCtx);
  const [welcome, setWelcome] = useState(false);
  if (view.status === 'empty') {
    return (
      <Frame>
        <Onboarding onCreated={setWelcome} />
      </Frame>
    );
  }
  if (view.status === 'locked') {
    return (
      <Frame>
        <Unlock />
      </Frame>
    );
  }
  if (welcome && opts.mode === 'full') {
    return (
      <Frame>
        <YourAddress onDone={() => setWelcome(false)} />
      </Frame>
    );
  }
  if (opts.mode === 'requests') {
    return (
      <Frame account>
        <RequestQueue origin={opts.requestOrigin} idle={opts.idle} />
      </Frame>
    );
  }
  return platform.variant === 'web' ? <WebLayout /> : <PopupLayout />;
}

/** Minimal chrome for onboarding, unlock and request windows: the brand and the signing account. */
function Frame({ children, account }: { children: ReactNode; account?: boolean }) {
  const view = useView();
  const platform = usePlatform();
  return (
    <div
      className={platform.variant === 'web' ? 'wl-frame' : 'wl-frame wl-frame--compact'}
      data-app="wallet"
    >
      <TestnetBar chainId={view.network.chainId} height={null} />
      <header className="wl-frame__bar">
        <span className="wl-brand">
          <Mark size={20} title={null} className="wl-brand__mark" />
          <span className="wl-brand__name">{BRAND.short} Wallet</span>
        </span>
        {account && view.status === 'unlocked' && <SigningAccount />}
      </header>
      <main className="wl-frame__main" id="main">
        {view.network.custom && <CustomNodeNotice />}
        {children}
      </main>
      <p className="wl-foot">Testnet. Not financial advice.</p>
    </div>
  );
}

/** The account that approves requests, with its short emoji spelling (request windows). */
function SigningAccount() {
  const account = useAccount();
  const emoji = useEmojiAddress(account?.address);
  if (!account) return null;
  return (
    <span className="wl-chip" data-testid="signing-account" title={account.address}>
      <span className="wl-chip__name">{cleanText(account.name)}</span>
      {emoji ? (
        <EmojiAddress emoji={emoji} display="short" copy={false} />
      ) : (
        <span className="dg-mono">{shortAddress(account.address)}</span>
      )}
    </span>
  );
}

function CustomNodeNotice() {
  return (
    <Notice tone="warn" title="Custom node in use">
      Balances and history come from a node you set in Settings.
    </Notice>
  );
}

// ------------------------------------------------------------------------------------ layouts

const NAV = [
  { to: '/', label: 'Home', icon: <HomeIcon size={20} strokeWidth={1.5} /> },
  { to: '/send', label: 'Send', icon: <ArrowUpRight size={20} strokeWidth={1.5} /> },
  { to: '/swap', label: 'Swap', icon: <ArrowLeftRight size={20} strokeWidth={1.5} /> },
  { to: '/stake', label: 'Stake', icon: <Landmark size={20} strokeWidth={1.5} /> },
  { to: '/settings', label: 'Settings', icon: <SettingsIcon size={20} strokeWidth={1.5} /> },
] as const;

function useTabs(): MobileTab[] {
  const router = useRouter();
  const { pathname } = useLocation();
  return NAV.map((n) => ({
    href: router.history.createHref(n.to),
    label: n.label,
    icon: n.icon,
    active: n.to === '/' ? pathname === '/' : pathname.startsWith(n.to),
  }));
}

const ROUTE_PATHS = new Set([
  '/',
  '/send',
  '/receive',
  '/swap',
  '/stake',
  '/names',
  '/sites',
  '/settings',
  '/requests',
]);

/** Same-origin `<a href>` clicks to wallet routes (tab bar, brand link) navigate in-app, no reload. */
function useInAppLinks() {
  const router = useRouter();
  return (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
      return;
    const a = (e.target as HTMLElement).closest('a');
    if (!a || a.target || a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    const href = url.hash.startsWith('#/') ? url.hash.slice(1) : url.pathname + url.search;
    if (!ROUTE_PATHS.has(href.split('?')[0] ?? '')) return;
    e.preventDefault();
    void router.navigate({ href });
  };
}

/** Live dot of the top bar from the WebSocket status. */
function useLiveStatus(): 'live' | 'reconnecting' | 'offline' {
  const { ws } = useDegen();
  const s = useSyncExternalStore(
    (cb) => ws.onStatus(cb),
    () => ws.status,
  );
  return s === 'open'
    ? 'live'
    : s === 'connecting' || s === 'reconnecting'
      ? 'reconnecting'
      : 'offline';
}

function PendingRequests() {
  const view = useView();
  const { pathname } = useLocation();
  if (view.requests.length === 0 || pathname === '/requests') return null;
  return (
    <Notice
      tone="warn"
      title={`${view.requests.length} site request${view.requests.length > 1 ? 's' : ''} waiting`}
    >
      <Link to="/requests" className="wl-link">
        Review now
      </Link>
    </Notice>
  );
}

function AccountSwitch({ compact }: { compact?: boolean }) {
  const view = useView();
  const backend = useBackend();
  const account = useAccount();
  const visible = view.accounts.filter((a) => !a.hidden || a.id === view.selectedId);
  return (
    <div className={compact ? 'wl-account wl-account--compact' : 'wl-account'}>
      <Select
        label="Account"
        hideLabel
        value={account?.id ?? ''}
        onChange={(e) => void backend.selectAccount(e.target.value)}
        options={visible.map((a) => ({
          value: a.id,
          label: compact ? cleanText(a.name) : `${cleanText(a.name)} · ${shortAddress(a.address)}`,
        }))}
        data-testid="account-select"
      />
      <IconButton label="Lock wallet" onClick={() => void backend.lock()} size="sm">
        <Lock size={16} strokeWidth={1.5} />
      </IconButton>
    </div>
  );
}

function WebLayout() {
  const view = useView();
  useChainPolling(useAccount()?.address);
  const tabs = useTabs();
  const onClick = useInAppLinks();
  const { status } = useNetworkStatus();
  const live = useLiveStatus();
  return (
    <div onClickCapture={onClick}>
      <AppShell
        app="wallet"
        network={{ chainId: view.network.chainId, height: status?.height ?? null, status: live }}
        wallet={<AccountSwitch />}
        tabs={tabs}
        nav={
          <>
            {NAV.map((n) => (
              <Link key={n.to} to={n.to} activeOptions={{ exact: n.to === '/' }}>
                {n.label}
              </Link>
            ))}
          </>
        }
      >
        <div className="wl-page">
          <BrowserWalletWarning />
          {view.network.custom && <CustomNodeNotice />}
          <PendingRequests />
          <Outlet />
        </div>
      </AppShell>
    </div>
  );
}

function PopupLayout() {
  const view = useView();
  useChainPolling(useAccount()?.address);
  const platform = usePlatform();
  const tabs = useTabs();
  const onClick = useInAppLinks();
  const { status } = useNetworkStatus();
  return (
    <div className="wl-popup" data-app="wallet" onClickCapture={onClick}>
      <TestnetBar chainId={view.network.chainId} height={status?.height ?? null} />
      <header className="wl-popup__bar">
        <span className="wl-brand" title={`${BRAND.short} Wallet`}>
          <Mark size={22} title={null} className="wl-brand__mark" />
        </span>
        <AccountSwitch compact />
        {view.network.env !== 'testnet' && (
          <Badge tone="wait">{view.network.env.toUpperCase()}</Badge>
        )}
        {platform.expand && (
          <IconButton label="Open in a tab" onClick={platform.expand} size="sm">
            <Maximize2 size={16} strokeWidth={1.5} />
          </IconButton>
        )}
      </header>
      <main className="wl-popup__main" id="main">
        {view.network.custom && <CustomNodeNotice />}
        <PendingRequests />
        <Outlet />
        <p className="wl-foot">Testnet. Not financial advice.</p>
      </main>
      <MobileTabBar tabs={tabs} />
    </div>
  );
}
