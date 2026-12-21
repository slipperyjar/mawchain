/**
 * Chrome of the pre-launch site (03 §8, adapted: there is no live chain, wallet or search yet): a
 * top bar with the brand and page nav, the footer with the honesty lines, the mobile tab bar and the
 * toast region; the top bar carries the Glass / Ink look switch (03 §11.5). No TESTNET strip: the site is a landing about the chain and the testnet is not
 * announced yet, so only the roadmap names it (DECISIONS, "Pre-launch site without testnet
 * mentions"). Placeholder X / Telegram URLs from chain.json are not linked (Footer filters them).
 */
import { BRAND } from '@degen/config';
import { Footer, Mark, MobileTabBar, Toaster, cn, type MobileTab } from '@degen/ui';
import { BookOpen, Boxes, Map, Waves } from 'lucide-react';
import type { ReactNode } from 'react';
import { useReveal } from '../lib/reveal.ts';
import { PageField } from '../sections/halftone.tsx';
import { LookSwitch } from './LookSwitch.tsx';

export type SitePage =
  'home' | 'waitlist' | 'chain' | 'ecosystem' | 'roadmap' | 'privacy' | 'notfound';

const WAITLIST = '/waitlist/';

const NAV: Array<{ page: SitePage; href: string; label: string }> = [
  { page: 'chain', href: '/chain/', label: 'Chain' },
  { page: 'ecosystem', href: '/ecosystem/', label: 'Ecosystem' },
  { page: 'roadmap', href: '/roadmap/', label: 'Roadmap' },
];

function tabs(page: SitePage): MobileTab[] {
  const s = 16;
  const w = 1.5;
  return [
    {
      href: page === 'waitlist' ? '#enlist' : WAITLIST,
      label: 'Waitlist',
      icon: <Waves size={s} strokeWidth={w} />,
      active: page === 'waitlist',
    },
    {
      href: '/chain/',
      label: 'Chain',
      icon: <BookOpen size={s} strokeWidth={w} />,
      active: page === 'chain',
    },
    {
      href: '/ecosystem/',
      label: 'Ecosystem',
      icon: <Boxes size={s} strokeWidth={w} />,
      active: page === 'ecosystem',
    },
    {
      href: '/roadmap/',
      label: 'Roadmap',
      icon: <Map size={s} strokeWidth={w} />,
      active: page === 'roadmap',
    },
  ];
}

export function SiteShell({ page, children }: { page: SitePage; children: ReactNode }) {
  useReveal();
  return (
    <div className="dg-shell dg-shell--tabs wl-shell" data-app="waitlist">
      <PageField />
      <a className="dg-skip" href="#main">
        Skip to content
      </a>
      <header className="dg-topbar wl-top">
        <a className="dg-topbar__brand" href="/" aria-label={`${BRAND.name}, home`}>
          <Mark size={26} title={null} className="wl-top__mark" />
          <span className="dg-topbar__name wl-top__name">{BRAND.name}</span>
        </a>
        <nav className="dg-topbar__nav" aria-label="Site">
          {NAV.map((n) => (
            <a key={n.page} href={n.href} aria-current={page === n.page ? 'page' : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="dg-topbar__end">
          <LookSwitch />
          <a
            href={page === 'waitlist' ? '#enlist' : WAITLIST}
            className={cn('dg-btn dg-btn--primary dg-btn--sm dg-btn--filled', 'wl-top__cta')}
          >
            <span className="dg-btn__content">
              <span className="dg-btn__label">Join waitlist</span>
            </span>
          </a>
        </div>
      </header>
      <main id="main" className="dg-shell__main" tabIndex={-1}>
        {children}
      </main>
      <Footer
        note="Not financial advice."
        links={[
          { label: 'Waitlist', href: WAITLIST },
          { label: 'Chain', href: '/chain/' },
          { label: 'Ecosystem', href: '/ecosystem/' },
          { label: 'Roadmap', href: '/roadmap/' },
          { label: 'Privacy', href: '/privacy/' },
          { label: 'X', href: BRAND.x },
          { label: 'Telegram', href: BRAND.telegram },
        ]}
        extra={<p className="wl-footer-extra">Nothing is for sale.</p>}
      />
      <MobileTabBar tabs={tabs(page)} />
      <Toaster />
    </div>
  );
}
