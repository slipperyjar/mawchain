/**
 * Screener chrome (03 §8): TESTNET strip, top bar with the MAW mark, ⌘K search, network status,
 * theme switch, wallet; desktop nav and a 5-item mobile tab bar. Same-origin links route inside the
 * SPA.
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { Flame, Moon, Rocket, Sparkles, Star, Sun, TrendingUp } from 'lucide-react';
import { CHAIN, getEnv } from '@degen/config';
import { useDegen, useNetworkStatus } from '@degen/react';
import { links } from '@degen/sdk/links';
import type { SearchResult } from '@degen/types';
import { AppShell, COLORS, INK_COLORS, IconButton, type MobileTab, type Theme } from '@degen/ui';
import { AlertWatcher } from '../data/alerts';
import { useSocketLive } from '../data/live';
import { useWatchlistSync } from '../data/watchlist-sync';
import { useScreenerTheme } from '../lib/theme';
import { WalletControl } from './WalletControl';

const NAV: Array<{ to: string; label: string; icon: ReactNode }> = [
  { to: '/', label: 'Trending', icon: <Flame size={20} strokeWidth={1.5} /> },
  { to: '/new', label: 'New', icon: <Sparkles size={20} strokeWidth={1.5} /> },
  { to: '/gainers', label: 'Gainers', icon: <TrendingUp size={20} strokeWidth={1.5} /> },
  { to: '/graduated', label: 'Graduated', icon: <Rocket size={20} strokeWidth={1.5} /> },
  { to: '/watchlist', label: 'Watchlist', icon: <Star size={20} strokeWidth={1.5} /> },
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

/** Routes same-origin `<a href>` clicks (kit components render plain anchors) through the router. */
function useInternalLinks() {
  const router = useRouter();
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target || a.hasAttribute('download') || !a.href) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith('/embed/')) return;
      e.preventDefault();
      void router.navigate({ href: `${url.pathname}${url.search}${url.hash}` });
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [router]);
}

/** The browser bar follows the page colour of the theme (`index.html` sets it for first paint). */
function useThemeColorMeta(theme: Theme) {
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', theme === 'ink' ? INK_COLORS['mud-950'] : COLORS['mud-950']);
  }, [theme]);
}

function ThemeToggle() {
  const theme = useScreenerTheme((s) => s.theme);
  const toggle = useScreenerTheme((s) => s.toggle);
  const next = theme === 'ink' ? 'glass' : 'ink';
  return (
    <IconButton label={`Switch to the ${next} theme`} onClick={toggle}>
      {theme === 'ink' ? (
        <Sun size={18} strokeWidth={1.5} aria-hidden />
      ) : (
        <Moon size={18} strokeWidth={1.5} aria-hidden />
      )}
    </IconButton>
  );
}

export function ScreenerShell({ children }: { children: ReactNode }) {
  const { api } = useDegen();
  const { status } = useNetworkStatus();
  const live = useSocketLive();
  useInternalLinks();
  useWatchlistSync();
  const theme = useScreenerTheme((s) => s.theme);
  useThemeColorMeta(theme);
  const path = useRouterState({ select: (s) => s.location.pathname });

  const tabs: MobileTab[] = useMemo(
    () =>
      NAV.map((n) => ({
        href: n.to,
        label: n.label,
        icon: n.icon,
        active: n.to === '/' ? path === '/' : path.startsWith(n.to),
      })),
    [path],
  );

  return (
    <AppShell
      app="screener"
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
      nav={
        <>
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              activeOptions={{ exact: n.to === '/' }}
              activeProps={{ 'aria-current': 'page' }}
            >
              {n.label}
            </Link>
          ))}
          <Link to="/api" activeProps={{ 'aria-current': 'page' }}>
            API
          </Link>
        </>
      }
      wallet={
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <WalletControl />
        </div>
      }
      footerExtra={
        <Link to="/api" className="text-bone-dim underline-offset-4 hover:underline">
          Public API
        </Link>
      }
    >
      <AlertWatcher />
      {children}
    </AppShell>
  );
}
