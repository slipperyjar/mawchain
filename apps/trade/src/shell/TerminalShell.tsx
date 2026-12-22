/**
 * Terminal chrome (03 §8, P13 §6): TESTNET strip, top bar with the MAW mark, ⌘K search,
 * network status, trading wallet chip, settings, sound, main wallet; dense density; desktop nav and
 * a 4-item mobile tab bar. Mounts the app-wide runtimes: account sync, balances and trades of the
 * trading wallets, tracked feed, alerts, hotkeys, auto-lock activity and the latency overlay.
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { BriefcaseBusiness, Crosshair, Radar, Settings, Wallet } from 'lucide-react';
import { CHAIN, getEnv } from '@degen/config';
import { useNetworkStatus } from '@degen/react';
import { links } from '@degen/sdk/links';
import type { SearchResult } from '@degen/types';
import {
  AppShell,
  COLORS,
  INK_COLORS,
  IconButton,
  SoundToggle,
  type MobileTab,
  type Theme,
} from '@degen/ui';
import { AlertsRuntime } from '../data/alerts';
import { useBalanceInvalidation } from '../data/balances';
import { useSocketLive } from '../data/live';
import { useMyTradeFeed } from '../data/my-trades';
import { useAccountSync } from '../data/sync';
import { useTrackedFeedRuntime } from '../data/tracked-feed';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { useTerminal, useTradingAddresses } from '../terminal/context';
import { CheatSheet } from './CheatSheet';
import { DebugOverlay, debugEnabled } from './DebugOverlay';
import { ActivityRuntime, HotkeysRuntime, SoundBridge } from './runtime';
import { SettingsDialog } from './SettingsDialog';
import { TradingChip } from './TradingChip';
import { TradingWalletDialogs } from './TradingWalletDialogs';
import { ConnectDialog, WalletControl } from './WalletControl';

const NAV: Array<{ to: string; label: string; icon: ReactNode }> = [
  { to: '/pulse', label: 'Pulse', icon: <Crosshair size={20} strokeWidth={1.5} /> },
  { to: '/portfolio', label: 'Portfolio', icon: <BriefcaseBusiness size={20} strokeWidth={1.5} /> },
  { to: '/tracker', label: 'Tracker', icon: <Radar size={20} strokeWidth={1.5} /> },
];

/** Search results: tokens open here, everything else in Scan (02 §8). */
export function searchHref(r: SearchResult): string {
  const l = links();
  switch (r.kind) {
    case 'token':
      return `/t/${encodeURIComponent(r.id)}`;
    case 'address':
      return l.scan.address(r.id);
    case 'tx':
      return l.scan.tx(r.id);
    case 'block':
      return l.scan.block(Number(r.id));
    case 'name':
      return l.scan.name(r.id);
    case 'pool':
      return l.scan.pool(Number(r.id));
    case 'collection':
      return l.nft.collection(r.id);
  }
}

/** Same-origin `<a href>` clicks (kit components render plain anchors) route inside the SPA. */
function useInternalLinks() {
  const router = useRouter();
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target || a.hasAttribute('download') || !a.href) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.hash && url.pathname === window.location.pathname) return;
      e.preventDefault();
      void router.navigate({ href: `${url.pathname}${url.search}${url.hash}` });
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [router]);
}

/** The browser chrome (mobile address bar) takes the page colour of the active theme. */
function useThemeColorMeta(theme: Theme) {
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', theme === 'ink' ? INK_COLORS['mud-950'] : COLORS['mud-950']);
  }, [theme]);
}

function Runtimes() {
  const addresses = useTradingAddresses();
  useAccountSync();
  useBalanceInvalidation(addresses);
  useMyTradeFeed(addresses);
  useTrackedFeedRuntime();
  return (
    <>
      <AlertsRuntime />
      <HotkeysRuntime />
      <ActivityRuntime />
      <SoundBridge />
    </>
  );
}

export function TerminalShell({ children }: { children: ReactNode }) {
  const { api, wallets } = useTerminal();
  const { status } = useNetworkStatus();
  const live = useSocketLive();
  const set = useUi((s) => s.set);
  const openWallet = useUi((s) => s.openWallet);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const theme = useSettings((s) => s.prefs.theme);
  const debug = useMemo(() => debugEnabled(), []);
  useInternalLinks();
  useThemeColorMeta(theme);

  useEffect(() => {
    void wallets.init();
  }, [wallets]);

  const tabs: MobileTab[] = useMemo(
    () => [
      ...NAV.map((n) => ({
        href: n.to,
        label: n.label,
        icon: n.icon,
        active: path === n.to || (n.to === '/pulse' && path === '/'),
      })),
      {
        href: '#trading-wallets',
        label: 'Wallets',
        icon: <Wallet size={20} strokeWidth={1.5} />,
        onClick: () => openWallet({ kind: 'manage' }),
      },
    ],
    [path, openWallet],
  );

  return (
    <AppShell
      app="trade"
      density="dense"
      theme={theme}
      network={{
        chainId: status?.chainId ?? CHAIN.chainIds[getEnv()],
        height: status?.height ?? null,
        status: live,
      }}
      search={(q, signal) => api.search(q, signal)}
      searchHref={searchHref}
      tabs={tabs}
      nav={NAV.map((n) => (
        <Link key={n.to} to={n.to} activeProps={{ 'aria-current': 'page' }}>
          {n.label}
        </Link>
      ))}
      wallet={
        <div className="flex items-center gap-2">
          <TradingChip />
          <span className="hidden md:inline-flex">
            <SoundToggle />
          </span>
          <IconButton label="Settings" onClick={() => set({ settings: true })}>
            <Settings size={18} strokeWidth={1.5} />
          </IconButton>
          <WalletControl />
        </div>
      }
    >
      <Runtimes />
      {children}
      <TradingWalletDialogs />
      <SettingsDialog />
      <CheatSheet />
      <ConnectDialog />
      {debug && <DebugOverlay />}
    </AppShell>
  );
}
