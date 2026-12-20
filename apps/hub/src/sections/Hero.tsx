/**
 * Hero (P16 §1.2, MAW 03 §11): the network name on fluted glass (the LCP element: prerendered DOM
 * text), a ≤ 20-word subtitle, two CTAs, the rippled mark and the live stats from WS `status`.
 */
import { BRAND } from '@degen/config';
import { formatCount, formatHeight } from '@degen/sdk/core';
import { Eyebrow, GlassBackdrop, LiveDot, MawRipple } from '@degen/ui';
import type { NetworkStatus } from '@degen/types';
import { TAGLINE } from '../meta.ts';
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

/** "MAW Chain" → ["MAW", "Chain"]: the last word is set lighter. One word stays whole. */
export function splitBrandName(name: string): [string, string] {
  const at = name.trim().lastIndexOf(' ');
  return at > 0 ? [name.slice(0, at), name.slice(at + 1)] : [name.trim(), ''];
}

const LIVE_TEXT: Record<LiveStatus, string> = {
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

export function Hero({ status, live, tokens24h }: HeroProps) {
  const stats: Array<{ label: string; value: string }> = [
    { label: 'Block', value: status ? formatHeight(status.height) : '…' },
    { label: 'Block time', value: status ? formatBlockTime(status.blockTimeMs) : '…' },
    { label: 'TPS 1m', value: status ? formatTps(status.tps1m) : '…' },
    { label: 'Validators', value: status ? formatCount(status.validators) : '…' },
    {
      label: 'Coins 24h',
      value: tokens24h ? `${formatCount(tokens24h.value)}${tokens24h.capped ? '+' : ''}` : '…',
    },
  ];
  const [head, tail] = splitBrandName(BRAND.name);
  return (
    <section className="hub-hero" aria-labelledby="hero-title">
      <GlassBackdrop variant="hero" />
      <div className="hub-hero__inner">
        <div className="hub-hero__copy">
          <Eyebrow className="hub-hero__eyebrow">
            Testnet{status ? ` · ${status.chainId}` : ''}
          </Eyebrow>
          <h1 id="hero-title" className="hub-hero__title">
            {head}
            {tail && (
              <>
                {' '}
                <span>{tail}</span>
              </>
            )}
          </h1>
          <p className="hub-hero__sub">{TAGLINE}</p>
          <div className="hub-hero__ctas">
            <a className="dg-btn dg-btn--primary dg-btn--lg dg-btn--filled" href="#get-started">
              <span className="dg-btn__content">
                <span className="dg-btn__label">Get started</span>
              </span>
            </a>
            <AddNetwork />
          </div>
        </div>
        <span className="hub-hero__emblem" aria-hidden>
          <MawRipple rings={12} start={12} step={20} width={2} from={0.85} to={0.1} box={340} />
        </span>
      </div>
      <div className="hub-strip">
        <p className="hub-strip__head">
          <LiveDot status={live} size="sm" />
          <span>{LIVE_TEXT[live]}</span>
        </p>
        <dl className="hub-strip__grid" aria-label="Live network stats">
          {stats.map((s) => (
            <div key={s.label} className="hub-strip__cell">
              <dt className="hub-strip__label">{s.label}</dt>
              <dd className="hub-strip__value">{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
