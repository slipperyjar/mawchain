/**
 * Apps (P16 §1.3, MAW 03 §11): every app as a glass tile with its icon, one line and a live number
 * where the network has one. The two flagship apps take a double tile on wide screens. Apps that
 * ship in testnet β (M3, 04-roadmap §2) carry a Beta badge.
 */
import { BRAND, DENOM, type AppName } from '@degen/config';
import { formatCompact, formatCount, formatHeight } from '@degen/sdk/core';
import { Badge, INSIGNIA, Insignia, SectionHead, links, type InsigniaApp } from '@degen/ui';
import { ArrowUpRight } from 'lucide-react';
import type { Counted, Summed } from '../data/stats.ts';
import { memo } from 'react';

export interface AppsLive {
  coins24h: Counted | null;
  volume24h: Summed | null;
  sales24h: Counted | null;
  height: number | null;
}

type Size = 'xl' | 'lg' | 'md';

export interface AppItem {
  app: Exclude<AppName, 'hub'>;
  size: Size;
  line: string;
  /** milestone the app ships in (04-roadmap §2) */
  phase: 'α' | 'β';
  stat?: (l: AppsLive) => { value: string; label: string } | null;
}

const capped = (c: Counted) => `${formatCount(c.value)}${c.capped ? '+' : ''}`;

export const APPS: AppItem[] = [
  {
    app: 'pump',
    size: 'xl',
    phase: 'α',
    line: 'Deploy a coin on a bonding curve. Graduates into a pool.',
    stat: (l) => (l.coins24h ? { value: capped(l.coins24h), label: 'coins 24h' } : null),
  },
  {
    app: 'trade',
    size: 'xl',
    phase: 'β',
    line: 'Pulse columns, one-tap trades, trading wallets, PnL.',
  },
  {
    app: 'swap',
    size: 'lg',
    phase: 'α',
    line: 'Constant-product pools. Any pair in up to three hops.',
    stat: (l) =>
      l.volume24h
        ? {
            value: `${formatCompact(l.volume24h.value)}${l.volume24h.capped ? '+' : ''}`,
            label: `${DENOM.display} vol 24h`,
          }
        : null,
  },
  {
    app: 'screener',
    size: 'lg',
    phase: 'α',
    line: 'Every pair, trend and risk flag in one table.',
  },
  {
    app: 'nft',
    size: 'lg',
    phase: 'β',
    line: 'Mint drops, list, sweep and bid on NFTs.',
    stat: (l) => (l.sales24h ? { value: capped(l.sales24h), label: 'sales 24h' } : null),
  },
  {
    app: 'bridge',
    size: 'lg',
    phase: 'β',
    line: 'Test assets from Solana devnet and Base Sepolia.',
  },
  {
    app: 'wallet',
    size: 'xl',
    phase: 'α',
    line: 'Seed phrase, tokens, NFTs, names, dApp connect.',
  },
  {
    app: 'scan',
    size: 'xl',
    phase: 'α',
    line: 'Every block, tx, token and name, decoded.',
    stat: (l) => (l.height !== null ? { value: formatHeight(l.height), label: 'block' } : null),
  },
  { app: 'faucet', size: 'md', phase: 'α', line: `Test ${DENOM.display} for a linked X account.` },
  {
    app: 'names',
    size: 'md',
    phase: 'β',
    line: 'Claim a name. Shown instead of your address.',
  },
  { app: 'quests', size: 'md', phase: 'β', line: 'Testnet campaign: tasks, points, referrals.' },
  { app: 'docs', size: 'md', phase: 'α', line: 'Guides for traders, builders and validators.' },
];

export const Apps = memo(function Apps({ live }: { live: AppsLive }) {
  return (
    <section id="apps" className="hub-section hub-apps" aria-labelledby="apps-title">
      <SectionHead
        id="apps-title"
        index="01"
        mark="Apps"
        title="Every app, one address"
        sub="Trade, launch, collect and look things up on one network. Apps marked Beta open in testnet β."
      />
      <ul className="hub-apps__grid">
        {APPS.map((it) => {
          const stat = it.stat?.(live) ?? null;
          const label = INSIGNIA[it.app as InsigniaApp].label;
          return (
            <li key={it.app} className={`hub-app hub-app--${it.size}`}>
              <a
                className="hub-app__link"
                href={links().app(it.app)}
                aria-label={`${BRAND.short} ${label}${it.phase === 'β' ? ', beta' : ''}`}
                aria-describedby={
                  it.stat ? `app-${it.app}-line app-${it.app}-stat` : `app-${it.app}-line`
                }
              >
                <span className="hub-app__top">
                  <span className="hub-app__icon">
                    <Insignia app={it.app} size={it.size === 'xl' ? 30 : 24} title={null} />
                  </span>
                  {it.phase === 'β' && (
                    <Badge tone="olive" title="Ships in testnet β (milestone M3)">
                      Beta
                    </Badge>
                  )}
                  <ArrowUpRight className="hub-app__go" size={18} strokeWidth={1.75} aria-hidden />
                </span>
                <span className="hub-app__name">
                  <span className="hub-app__brand">{BRAND.short} </span>
                  {label}
                </span>
                <span id={`app-${it.app}-line`} className="hub-app__line">
                  {it.line}
                  {it.phase === 'β' && <span className="hub-sr"> Ships in testnet β.</span>}
                </span>
                {it.stat && (
                  <span id={`app-${it.app}-stat`} className="hub-app__stat">
                    {stat ? (
                      <>
                        <span className="hub-app__value">{stat.value}</span>{' '}
                        <span className="hub-app__unit">{stat.label}</span>
                      </>
                    ) : (
                      <span className="hub-app__unit">…</span>
                    )}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
});
