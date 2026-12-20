/**
 * "The Arsenal" (P16 §1.3): not a card grid but a gear crate — app patches lie in foam cut-outs of
 * different sizes. Hover or focus lifts an item and shows one line plus a live number. Apps that
 * ship in testnet β (M3, 04-roadmap §2) carry a `[ β ]` marking with the milestone.
 */
import type { AppName } from '@degen/config';
import { formatCompact, formatCount, formatHeight } from '@degen/sdk/core';
import { INSIGNIA, Insignia, links, type InsigniaApp } from '@degen/ui';
import type { Counted, Summed } from '../data/stats.ts';
import { memo } from 'react';

export interface ArsenalLive {
  coins24h: Counted | null;
  volume24h: Summed | null;
  sales24h: Counted | null;
  height: number | null;
}

type Size = 'xl' | 'lg' | 'md';

export interface ArsenalItem {
  app: Exclude<AppName, 'hub'>;
  size: Size;
  line: string;
  /** milestone the app ships in (04-roadmap §2) */
  phase: 'α' | 'β';
  stat?: (l: ArsenalLive) => { value: string; label: string } | null;
}

const capped = (c: Counted) => `${formatCount(c.value)}${c.capped ? '+' : ''}`;

export const ARSENAL: ArsenalItem[] = [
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
            label: 'DEGEN vol 24h',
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
    size: 'lg',
    phase: 'α',
    line: 'Seed phrase, tokens, NFTs, names, dApp connect.',
  },
  {
    app: 'scan',
    size: 'lg',
    phase: 'α',
    line: 'Every block, tx, token and name, decoded.',
    stat: (l) => (l.height !== null ? { value: formatHeight(l.height), label: 'block' } : null),
  },
  { app: 'faucet', size: 'md', phase: 'α', line: 'Test DEGEN for a linked X account.' },
  {
    app: 'names',
    size: 'md',
    phase: 'β',
    line: 'Claim a .degen name. Shown instead of your address.',
  },
  { app: 'quests', size: 'md', phase: 'β', line: 'Testnet campaign: tasks, points, referrals.' },
  { app: 'docs', size: 'md', phase: 'α', line: 'Guides for traders, builders and validators.' },
];

export const Arsenal = memo(function Arsenal({ live }: { live: ArsenalLive }) {
  return (
    <section id="arsenal" className="hub-section hub-arsenal" aria-labelledby="arsenal-title">
      <header className="hub-section__head">
        <span className="dg-mark">UNIT-01</span>
        <h2 id="arsenal-title" className="hub-section__title">
          The Arsenal
        </h2>
        <p className="hub-section__lede">Every tool of the trench, one network, one address.</p>
      </header>
      <div className="hub-crate">
        <div className="hub-crate__lid" aria-hidden>
          <span className="dg-mark">LOT 0042 · FIELD KIT</span>
          <span className="dg-mark">HANDLE WITH CARE</span>
        </div>
        <ul className="hub-crate__foam">
          {ARSENAL.map((it, i) => {
            const stat = it.stat?.(live) ?? null;
            const label = INSIGNIA[it.app as InsigniaApp].label;
            return (
              <li key={it.app} className={`hub-slot hub-slot--${it.size}`}>
                <a
                  className="hub-slot__item"
                  href={links().app(it.app)}
                  aria-describedby={`slot-${it.app}-line`}
                >
                  <span className="hub-slot__lot dg-mark" aria-hidden>
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  {it.phase === 'β' && (
                    <span
                      className="hub-slot__phase dg-mark"
                      title="Ships in testnet β (milestone M3)"
                    >
                      [ β ]
                    </span>
                  )}
                  <span className="hub-slot__patch">
                    <Insignia
                      app={it.app}
                      size={it.size === 'xl' ? 56 : it.size === 'lg' ? 44 : 36}
                      title={null}
                    />
                  </span>
                  <span className="hub-slot__name">{label}</span>
                  <span id={`slot-${it.app}-line`} className="hub-slot__line">
                    {it.line}
                    {it.phase === 'β' && <span className="hub-sr"> Ships in testnet β.</span>}
                  </span>
                  <span className="hub-slot__stat">
                    {stat ? (
                      <>
                        <span className="dg-mono hub-slot__value">{stat.value}</span>{' '}
                        <span className="dg-mark">{stat.label}</span>
                      </>
                    ) : it.stat ? (
                      <span className="dg-mark">…</span>
                    ) : null}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
});
