/**
 * Hero (P16 §1.2): a giant stencil headline from `brand.name` (the LCP element: prerendered DOM
 * text), a ≤ 20-word subtitle, two CTAs and the live instrument strip from WS `status`.
 */
import { BRAND } from '@degen/config';
import { formatCount, formatHeight } from '@degen/sdk/core';
import { LiveDot, StencilLabel } from '@degen/ui';
import type { NetworkStatus } from '@degen/types';
import { TAGLINE } from '../meta.ts';
import { TopoCanvas } from '../topo/TopoCanvas.tsx';
import { AddNetwork } from './AddNetwork.tsx';
import type { Counted } from '../data/stats.ts';
import type { LiveStatus } from '@degen/ui';

export interface HeroProps {
  status: NetworkStatus | null;
  live: LiveStatus;
  tokens24h: Counted | null;
}

/** "812 ms" / "1.04 s" from milliseconds; integers only. */
export function formatBlockTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (Math.round(ms) < 1000) return `${Math.round(ms)} ms`;
  const centis = Math.round(ms / 10);
  return `${Math.floor(centis / 100)}.${String(centis % 100).padStart(2, '0')} s`;
}

export function formatTps(tps: number): string {
  if (!Number.isFinite(tps) || tps < 0) return '—';
  const tenths = Math.round(tps * 10);
  return tenths % 10 === 0 ? String(tenths / 10) : `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

export function Hero({ status, live, tokens24h }: HeroProps) {
  const stats: Array<{ label: string; value: string; unit?: string }> = [
    { label: 'Block', value: status ? formatHeight(status.height) : '…' },
    { label: 'Block time', value: status ? formatBlockTime(status.blockTimeMs) : '…' },
    { label: 'TPS 1m', value: status ? formatTps(status.tps1m) : '…' },
    { label: 'Validators', value: status ? formatCount(status.validators) : '…' },
    {
      label: 'Coins 24h',
      value: tokens24h ? `${formatCount(tokens24h.value)}${tokens24h.capped ? '+' : ''}` : '…',
    },
  ];
  return (
    <section className="hub-hero" aria-labelledby="hero-title">
      <TopoCanvas seed="hub" />
      <div className="hub-hero__inner">
        <div className="hub-hero__copy">
          <StencilLabel tone="chem" className="hub-hero__eyebrow">
            UNIT-00 · TESTNET OPS
          </StencilLabel>
          <h1 id="hero-title" className="hub-hero__title">
            {BRAND.name}
          </h1>
          <p className="hub-hero__sub">{TAGLINE}</p>
          <div className="hub-hero__ctas">
            <a className="dg-btn dg-btn--primary dg-btn--lg dg-btn--filled" href="#get-started">
              <span className="dg-btn__content">
                <span className="dg-btn__label">Start in the trench</span>
              </span>
            </a>
            <AddNetwork />
          </div>
        </div>
        <div className="hub-strip">
          <div className="hub-strip__head">
            <LiveDot status={live} size="sm" />
            <span className="dg-mark">
              {live === 'live'
                ? '[ LIVE ]'
                : live === 'reconnecting'
                  ? '[ RECONNECTING ]'
                  : '[ OFFLINE ]'}
            </span>
          </div>
          <dl className="hub-strip__grid" aria-label="Live network stats">
            {stats.map((s) => (
              <div key={s.label} className="hub-strip__cell">
                <dt className="dg-mark">{s.label}</dt>
                <dd className="hub-strip__value dg-mono">{s.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
