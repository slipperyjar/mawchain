/**
 * Scan chrome: the shared AppShell (TESTNET strip, top bar, ⌘K search, mobile tabs, footer) with the
 * live network status, plus the click handler that turns in-app `<a href="/…">` clicks into router
 * navigation (components from @degen/ui render plain anchors).
 */
import { useCallback, useEffect, type MouseEvent, type ReactNode } from 'react';
import { Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { Blocks, Home, Landmark, Search, ShieldCheck } from 'lucide-react';
import { useDegen, useNetworkStatus } from '@degen/react';
import { AppShell, type LiveStatus, type MobileTab } from '@degen/ui';
import { resultPath } from './lib/search';

const NAV: Array<{ to: string; label: string; icon: ReactNode; match: (p: string) => boolean }> = [
  { to: '/', label: 'Home', icon: <Home size={20} strokeWidth={1.5} />, match: (p) => p === '/' },
  {
    to: '/blocks',
    label: 'Blocks',
    icon: <Blocks size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/block') || p.startsWith('/tx'),
  },
  {
    to: '/validators',
    label: 'Validators',
    icon: <ShieldCheck size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/validator'),
  },
  {
    to: '/proposals',
    label: 'Governance',
    icon: <Landmark size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/proposal'),
  },
  {
    to: '/search',
    label: 'Search',
    icon: <Search size={20} strokeWidth={1.5} />,
    match: (p) => p.startsWith('/search'),
  },
];

function liveStatus(socket: string, ok: boolean): LiveStatus {
  if (socket === 'open') return 'live';
  if (socket === 'connecting' || socket === 'reconnecting') return 'reconnecting';
  return ok ? 'live' : 'offline';
}

/** Same-origin, in-app, unmodified left click on an anchor → router navigation. */
export function inAppHref(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return null;
  const a = (e.target as HTMLElement | null)?.closest?.('a');
  if (!a || a.hasAttribute('download')) return null;
  const href = a.getAttribute('href');
  if (!href || !href.startsWith('/') || href.startsWith('//')) return null;
  return href;
}

export function ScanShell() {
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { api, network } = useDegen();
  const { status, socket, isError } = useNetworkStatus();

  const onClickCapture = useCallback(
    (e: MouseEvent) => {
      const href = inAppHref(e);
      if (!href) return;
      e.preventDefault();
      router.history.push(href);
    },
    [router],
  );

  useEffect(() => {
    window.scrollTo?.(0, 0);
  }, [pathname]);

  const tabs: MobileTab[] = NAV.map((n) => ({
    href: n.to,
    label: n.label,
    icon: n.icon,
    active: n.match(pathname),
  }));

  return (
    <div onClickCapture={onClickCapture}>
      <AppShell
        app="scan"
        density="dense"
        network={{
          chainId: status?.chainId ?? network.chainId,
          height: status?.height ?? null,
          status: liveStatus(socket, !!status && !isError),
        }}
        search={(q, signal) => api.search(q, signal)}
        searchHref={(r) => resultPath(r)}
        onSearchSelect={(r) => router.history.push(resultPath(r))}
        tabs={tabs}
        nav={
          <nav aria-label="Scan" className="flex items-center gap-4 text-14">
            {NAV.slice(0, 4).map((n) => (
              <a
                key={n.to}
                href={n.to}
                aria-current={n.match(pathname) ? 'page' : undefined}
                className={n.match(pathname) ? 'text-bone' : 'text-bone-dim hover:text-bone'}
              >
                {n.label}
              </a>
            ))}
          </nav>
        }
      >
        <div className="mx-auto w-full max-w-[1280px] px-gap py-gap-lg">
          <Outlet />
        </div>
      </AppShell>
    </div>
  );
}
