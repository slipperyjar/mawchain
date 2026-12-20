import { APP_URLS, BRAND, getEnv, type AppName } from '@degen/config';
import { LayoutGrid, Search } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Mark } from '../brand/Brand';
import { INSIGNIA, SWITCHER_APPS, type InsigniaApp } from '../insignia/paths';
import { Insignia } from '../insignia/Insignia';
import { cn } from '../lib/cn';
import { formatHeight } from '../lib/format';
import { links } from '../lib/links';
import { isPlaceholderUrl } from '../lib/sanitize';
import type { Density, Theme } from '../tokens';
import { CommandPalette, type CommandPaletteProps, type SearchFn } from './CommandPalette';
import { LiveDot, type LiveStatus } from './feedback';
import { Popover } from './overlay';
import { Toaster } from './toast';

export interface NetworkState {
  chainId: string;
  /** latest block height; null until the first status arrives */
  height: number | null;
  status: LiveStatus;
}

// ---------------------------------------------------------------------------------------------

/**
 * 24px ink TESTNET strip on top of every page; cannot be hidden (03 §8.1). `note` replaces the
 * block height where there is no live chain to read.
 */
export function TestnetBar({
  chainId,
  height,
  note,
}: {
  chainId: string;
  height: number | null;
  note?: string;
}) {
  return (
    <div className="dg-testnet" role="note" aria-label="Testnet notice">
      <span className="dg-testnet__tag">Testnet</span>
      <span>Tokens have no value</span>
      <span className="dg-testnet__sep" aria-hidden>
        ·
      </span>
      <span className="dg-mono">{chainId}</span>
      <span className="dg-testnet__sep dg-testnet__opt" aria-hidden>
        ·
      </span>
      <span className="dg-mono dg-testnet__opt">
        {note ?? `block ${height === null ? '…' : formatHeight(height)}`}
      </span>
    </div>
  );
}

/** Live dot + block height; amber "Reconnecting" when the feed drops (03 §5). */
export function NetworkPill({
  status,
  height,
  className,
}: Omit<NetworkState, 'chainId'> & { className?: string }) {
  const label =
    status === 'live'
      ? `Network live, block ${height ?? 'unknown'}`
      : status === 'reconnecting'
        ? 'Reconnecting'
        : 'Offline';
  return (
    <span
      className={cn('dg-netpill', `dg-netpill--${status}`, className)}
      role="status"
      aria-label={label}
    >
      <LiveDot status={status} size="sm" />
      {status === 'live' ? (
        <span className="dg-mono">{height === null ? '…' : formatHeight(height)}</span>
      ) : (
        <span className="dg-mark dg-netpill__mark">
          {status === 'reconnecting' ? 'Reconnecting' : 'Offline'}
        </span>
      )}
    </span>
  );
}

export const FOOTER_NOTE = 'Testnet. Not financial advice. Tokens have no monetary value.';

export interface FooterLink {
  label: string;
  href: string;
}

/**
 * Footer (03 §8.5): disclaimer + Docs, Status, X, Telegram. Placeholder URLs are not linked.
 * `links` replaces the default set (the pre-launch site links what exists before launch); `note`
 * replaces the disclaimer (the pre-launch site describes the chain before the testnet is announced).
 */
export function Footer({
  extra,
  className,
  links: custom,
  note = FOOTER_NOTE,
}: {
  extra?: ReactNode;
  className?: string;
  links?: FooterLink[];
  note?: string;
}) {
  const items: FooterLink[] = custom ?? defaultFooterLinks();
  return (
    <footer className={cn('dg-footer', className)}>
      <p className="dg-footer__note">{note}</p>
      <nav aria-label="Footer">
        <ul className="dg-footer__links">
          {items
            .filter(({ href }) => !isPlaceholderUrl(href))
            .map(({ label, href }) => (
              <li key={label}>
                <a
                  href={href}
                  target={href.startsWith('http') ? '_blank' : undefined}
                  rel="noopener noreferrer"
                >
                  {label}
                </a>
              </li>
            ))}
        </ul>
      </nav>
      {extra}
    </footer>
  );
}

function defaultFooterLinks(): FooterLink[] {
  const l = links();
  return [
    { label: 'Docs', href: l.docs() },
    { label: 'Status', href: l.hubStatus() },
    { label: 'X', href: BRAND.x },
    { label: 'Telegram', href: BRAND.telegram },
  ];
}

// ---------------------------------------------------------------------------------------------

/** Grid of app icons on glass, linking to every product (03 §8.2). */
export function AppSwitcher({ current }: { current?: InsigniaApp }) {
  const urls = APP_URLS[getEnv()];
  return (
    <Popover
      label="Apps"
      side="bottom-start"
      trigger={
        <button
          type="button"
          className="dg-iconbtn dg-iconbtn--md dg-iconbtn--ghost"
          aria-label="Open app switcher"
          title="Apps"
        >
          <LayoutGrid size={18} strokeWidth={1.5} />
        </button>
      }
    >
      {(close) => (
        <nav className="dg-switcher" aria-label="Apps">
          <span className="dg-mark dg-switcher__head">{BRAND.name} apps</span>
          <ul className="dg-switcher__grid">
            {SWITCHER_APPS.map((app: AppName) => (
              <li key={app}>
                <a
                  href={urls[app]}
                  className={cn(
                    'dg-switcher__item',
                    app === current && 'dg-switcher__item--current',
                  )}
                  aria-current={app === current ? 'page' : undefined}
                  onClick={close}
                >
                  <span className="dg-patch">
                    <Insignia app={app} size={22} title={null} tone="bone" />
                  </span>
                  <span className="dg-switcher__label">{INSIGNIA[app].label}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </Popover>
  );
}

// ---------------------------------------------------------------------------------------------

export interface MobileTab {
  href: string;
  label: string;
  icon: ReactNode;
  active?: boolean;
  onClick?: () => void;
}

/** Bottom tab bar on mobile: 4–5 items, 56px + safe area (03 §8.4). */
export function MobileTabBar({ tabs }: { tabs: MobileTab[] }) {
  return (
    <nav className="dg-tabbar" aria-label="Sections">
      <ul>
        {tabs.slice(0, 5).map((t) => (
          <li key={t.href}>
            <a
              href={t.href}
              className={cn('dg-tabbar__item', t.active && 'dg-tabbar__item--active')}
              aria-current={t.active ? 'page' : undefined}
              onClick={t.onClick}
            >
              <span className="dg-tabbar__icon" aria-hidden>
                {t.icon}
              </span>
              <span>{t.label}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------

export interface TopBarProps {
  app: InsigniaApp;
  network: NetworkState;
  wallet?: ReactNode;
  /** opens the command palette; hidden when absent */
  onSearch?: () => void;
  /** desktop navigation links */
  nav?: ReactNode;
}

/** MAW mark + app name → app switcher → nav → ⌘K → network → wallet (03 §8.2). */
export function TopBar({ app, network, wallet, onSearch, nav }: TopBarProps) {
  const label = INSIGNIA[app].label;
  return (
    <header className="dg-topbar">
      <a
        className="dg-topbar__brand"
        href={links().app(app === 'bot' ? 'hub' : app)}
        aria-label={`${BRAND.short} ${label}, home`}
      >
        <Mark size={24} title={null} className="dg-topbar__mark" />
        <span className="dg-topbar__name">
          <span className="dg-topbar__brandname">{BRAND.short}</span>{' '}
          <span className="dg-topbar__appname">{label}</span>
        </span>
      </a>
      <AppSwitcher current={app} />
      {nav && (
        <nav className="dg-topbar__nav" aria-label={`${label} sections`}>
          {nav}
        </nav>
      )}
      <div className="dg-topbar__end">
        {onSearch && (
          <button
            type="button"
            className="dg-searchbtn"
            onClick={onSearch}
            aria-keyshortcuts="Control+K Meta+K"
          >
            <Search size={16} strokeWidth={1.5} aria-hidden />
            <span className="dg-searchbtn__text">Search</span>
            <kbd className="dg-kbd dg-searchbtn__kbd" aria-hidden>
              ⌘K
            </kbd>
          </button>
        )}
        <NetworkPill status={network.status} height={network.height} className="dg-topbar__net" />
        {wallet}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------------------------

export interface AppShellProps {
  app: InsigniaApp;
  network: NetworkState;
  /** usually <WalletButton/> */
  wallet?: ReactNode;
  /** global search for ⌘K (SDK `api.search`) */
  search?: SearchFn;
  searchHref?: CommandPaletteProps['hrefFor'];
  onSearchSelect?: CommandPaletteProps['onSelect'];
  /** mobile bottom tabs (4–5) */
  tabs?: MobileTab[];
  nav?: ReactNode;
  /** sets data-density on <html> (03 §7) */
  density?: Density;
  /** `glass` (default) or the dark `ink` variant; sets data-theme on <html> (03 §2.3) */
  theme?: Theme;
  footerExtra?: ReactNode;
  children: ReactNode;
}

/**
 * App chrome shared by every product (03 §8): TESTNET strip, top bar, app switcher, ⌘K, network
 * status, wallet button, mobile tab bar, footer, toast region.
 */
export function AppShell({
  app,
  network,
  wallet,
  search,
  searchHref,
  onSearchSelect,
  tabs,
  nav,
  density = 'comfort',
  theme,
  footerExtra,
  children,
}: AppShellProps) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    if (!theme) return;
    const html = document.documentElement;
    const prev = html.dataset.theme;
    if (theme === 'ink') html.dataset.theme = 'ink';
    else delete html.dataset.theme;
    return () => {
      if (prev === undefined) delete html.dataset.theme;
      else html.dataset.theme = prev;
    };
  }, [theme]);
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.dataset.density;
    html.dataset.density = density;
    return () => {
      if (prev === undefined) delete html.dataset.density;
      else html.dataset.density = prev;
    };
  }, [density]);
  return (
    <MotionConfig reducedMotion="user">
      <div className={cn('dg-shell', tabs && tabs.length > 0 && 'dg-shell--tabs')} data-app={app}>
        <a className="dg-skip" href="#main">
          Skip to content
        </a>
        <TestnetBar chainId={network.chainId} height={network.height} />
        <TopBar
          app={app}
          network={network}
          wallet={wallet}
          nav={nav}
          onSearch={search ? () => setPaletteOpen(true) : undefined}
        />
        <main id="main" className="dg-shell__main" tabIndex={-1}>
          {children}
        </main>
        <Footer extra={footerExtra} />
        {tabs && tabs.length > 0 && <MobileTabBar tabs={tabs} />}
        {search && (
          <CommandPalette
            open={paletteOpen}
            onOpenChange={setPaletteOpen}
            search={search}
            hrefFor={searchHref}
            onSelect={onSearchSelect}
          />
        )}
        <Toaster />
      </div>
    </MotionConfig>
  );
}
