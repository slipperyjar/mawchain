import { SIM_USD_RATE, type AppName } from '@degen/config';
import type { Token, TokenRisk, TokenWithStats, Window } from '@degen/types';
import { CircleHelp, ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { Insignia } from '../insignia/Insignia';
import { cn } from '../lib/cn';
import { compareDec, mulDec } from '../lib/decimal';
import { formatCount, formatPct, formatPrice } from '../lib/format';
import { links } from '../lib/links';
import { cleanText, safeHttpUrl, urlHost } from '../lib/sanitize';
import { Badge, Skeleton } from './feedback';
import { AddressLabel, TokenAvatar } from './labels';
import { Change, Compact, Price, TimeAgo } from './numbers';
import { Tooltip } from './overlay';

// ---------------------------------------------------------------------------------------------
// OpenIn (02 §8)

export interface OpenInProps {
  ta: string;
  origin: Token['origin'];
  status: Token['status'];
  /** the app rendering the row: shown as text, not a link */
  current?: AppName;
  className?: string;
}

type OpenTarget = { app: AppName; label: string; href: string };

/** Pump hidden for non-launchpad tokens, Swap hidden while on the curve (02 §8). */
export function openInTargets(
  ta: string,
  origin: Token['origin'],
  status: Token['status'],
): OpenTarget[] {
  const l = links();
  const out: OpenTarget[] = [];
  if (origin === 'launchpad') out.push({ app: 'pump', label: 'Pump', href: l.pump.token(ta) });
  out.push({ app: 'trade', label: 'Terminal', href: l.trade.token(ta) });
  out.push({ app: 'screener', label: 'Screener', href: l.screener.token(ta) });
  if (status !== 'curve')
    out.push({ app: 'swap', label: 'Swap', href: l.swap.home({ out: `t/${ta}` }) });
  out.push({ app: 'scan', label: 'Scan', href: l.scan.token(ta) });
  return out;
}

/** «Open in: Pump · Terminal · Screener · Swap · Scan» on every token page (00 §7). */
export function OpenIn({ ta, origin, status, current, className }: OpenInProps) {
  return (
    <nav className={cn('dg-openin', className)} aria-label="Open in other apps">
      <span className="dg-mark">Open in</span>
      <ul>
        {openInTargets(ta, origin, status).map((t) => (
          <li key={t.app}>
            {t.app === current ? (
              <span className="dg-openin__item dg-openin__item--current" aria-current="page">
                <Insignia app={t.app} size={16} title={null} />
                {t.label}
              </span>
            ) : (
              <a className="dg-openin__item" href={t.href}>
                <Insignia app={t.app} size={16} title={null} tone="dim" />
                {t.label}
              </a>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------
// TokenHeader

export interface TokenHeaderProps {
  token: TokenWithStats | null | undefined;
  window?: Window;
  loading?: boolean;
  /** right side (watch button, share…) */
  actions?: ReactNode;
  /** extra badges, e.g. <Badge kind="DEMO"/> */
  badges?: ReactNode;
  className?: string;
}

const WINDOW_LABEL: Record<Window, string> = { m5: '5m', h1: '1h', h6: '6h', h24: '24h' };

/** Avatar, name, symbol, TA, socials, price, change, mcap, liquidity, holders, age, badges. */
export function TokenHeader({
  token,
  window = 'h24',
  loading,
  actions,
  badges,
  className,
}: TokenHeaderProps) {
  if (!token) {
    return (
      <header className={cn('dg-tokenhead', className)} aria-busy={loading || undefined}>
        <Skeleton width={56} height={56} />
        <div className="dg-tokenhead__id">
          <Skeleton width={180} height={22} />
          <Skeleton width={120} height={12} />
        </div>
      </header>
    );
  }
  const s = token.stats;
  const name = cleanText(token.name, 48) || 'Unnamed';
  const symbol = cleanText(token.symbol, 12) || '???';
  const socials = (
    [
      ['X', token.socials.x],
      ['Telegram', token.socials.telegram],
      ['Website', token.socials.website],
    ] as const
  ).flatMap(([label, url]) => {
    const safe = safeHttpUrl(url);
    return safe ? [{ label, url: safe }] : [];
  });
  const usd =
    SIM_USD_RATE && s.priceUsdSim === null ? mulDec(s.priceQuote, SIM_USD_RATE) : s.priceUsdSim;
  const bridged = token.origin === 'bridge' || token.origin === 'ibc';
  return (
    <header className={cn('dg-tokenhead', className)}>
      <TokenAvatar src={token.image} seed={token.ta ?? token.denom} alt={symbol} size={56} />
      <div className="dg-tokenhead__id">
        <div className="dg-tokenhead__titles">
          <h1 className="dg-tokenhead__name">{name}</h1>
          <span className="dg-tokenhead__symbol dg-mono">{symbol}</span>
          <span className="dg-tokenhead__badges">
            {token.status === 'curve' && <Badge kind="ON CURVE" />}
            {(token.status === 'graduated' || token.status === 'amm') &&
              token.origin === 'launchpad' && <Badge kind="GRADUATED" />}
            {token.verified && <Badge kind="VERIFIED" />}
            {bridged && <Badge kind="BRIDGED" />}
            {token.hidden && <Badge kind="HIDDEN" />}
            {badges}
          </span>
        </div>
        <div className="dg-tokenhead__meta">
          {token.ta && <AddressLabel address={token.ta} kind="ta" />}
          {socials.map(({ label, url }) => (
            <a
              key={label}
              className="dg-tokenhead__social"
              href={url}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              title={urlHost(url)}
            >
              {label}
              <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
            </a>
          ))}
        </div>
      </div>
      {actions && <div className="dg-tokenhead__actions">{actions}</div>}
      <dl className="dg-tokenhead__stats">
        <div className="dg-stat dg-stat--lead">
          <dt className="dg-mark">Price</dt>
          <dd>
            <Price value={s.priceQuote} roll />
            {usd && (
              <span className="dg-tokenhead__usd">
                <span className="dg-mono">${formatPrice(usd)}</span> <Badge kind="SIM" />
              </span>
            )}
          </dd>
        </div>
        <div className="dg-stat">
          <dt className="dg-mark">{WINDOW_LABEL[window]}</dt>
          <dd>
            <Change value={s.change[window]} />
          </dd>
        </div>
        <div className="dg-stat">
          <dt className="dg-mark">MCap</dt>
          <dd>
            <Compact value={s.mcapQuote} suffix="DEGEN" />
          </dd>
        </div>
        <div className="dg-stat">
          <dt className="dg-mark">Liquidity</dt>
          <dd>
            <Compact value={s.liquidityQuote} suffix="DEGEN" />
          </dd>
        </div>
        <div className="dg-stat">
          <dt className="dg-mark">Holders</dt>
          <dd className="dg-mono dg-value">{formatCount(s.holders)}</dd>
        </div>
        <div className="dg-stat">
          <dt className="dg-mark">Age</dt>
          <dd>
            <TimeAgo ts={token.createdAt} />
          </dd>
        </div>
      </dl>
    </header>
  );
}

// ---------------------------------------------------------------------------------------------
// RiskPanel

export type RiskLevel = 'ok' | 'wait' | 'down';

/** [warn, danger] thresholds in percent. Above warn → --wait, above danger → --down. */
export interface RiskThresholds {
  creatorPct: [number, number];
  top10Pct: [number, number];
  snipersPct: [number, number];
  insidersPct: [number, number];
  bundlePct: [number, number];
}

export const DEFAULT_RISK_THRESHOLDS: RiskThresholds = {
  creatorPct: [5, 15],
  top10Pct: [30, 50],
  snipersPct: [5, 15],
  insidersPct: [10, 25],
  bundlePct: [10, 25],
};

export function riskLevel(value: string | null, [warn, danger]: [number, number]): RiskLevel {
  if (value === null) return 'ok';
  if (compareDec(value, String(danger)) > 0) return 'down';
  if (compareDec(value, String(warn)) > 0) return 'wait';
  return 'ok';
}

/** Rows of the panel, in display order (keys of `TokenRisk` that carry a flag). */
export type RiskKey =
  'creatorPct' | 'top10Pct' | 'snipers' | 'insidersPct' | 'bundlePct' | 'creatorSold';

export interface RiskPanelProps {
  risk: TokenRisk | null | undefined;
  thresholds?: Partial<RiskThresholds>;
  loading?: boolean;
  /** explanation per row (what it is, how it is computed); shown in a tooltip on a help button */
  hints?: Partial<Record<RiskKey, ReactNode>>;
  className?: string;
}

/** Creator %, top-10 %, snipers, insiders, bundle, creator sold — highlighted by thresholds. */
export function RiskPanel({ risk, thresholds, loading, hints, className }: RiskPanelProps) {
  const th = { ...DEFAULT_RISK_THRESHOLDS, ...thresholds };
  if (!risk) {
    return (
      <div className={cn('dg-risk', className)} aria-busy={loading || undefined}>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={16} />
        ))}
      </div>
    );
  }
  const rows: Array<{ key: RiskKey; label: string; value: string; level: RiskLevel }> = [
    {
      key: 'creatorPct',
      label: 'Creator holds',
      value: formatPct(risk.creatorPct),
      level: riskLevel(risk.creatorPct, th.creatorPct),
    },
    {
      key: 'top10Pct',
      label: 'Top 10 holders',
      value: formatPct(risk.top10Pct),
      level: riskLevel(risk.top10Pct, th.top10Pct),
    },
    {
      key: 'snipers',
      label: 'Snipers',
      value: `${formatCount(risk.snipers)} · ${formatPct(risk.snipersPct)}`,
      level: riskLevel(risk.snipersPct, th.snipersPct),
    },
    {
      key: 'insidersPct',
      label: 'Insiders',
      value: risk.insidersPct === null ? '—' : formatPct(risk.insidersPct),
      level: riskLevel(risk.insidersPct, th.insidersPct),
    },
    {
      key: 'bundlePct',
      label: 'Bundled',
      value: risk.bundlePct === null ? '—' : formatPct(risk.bundlePct),
      level: riskLevel(risk.bundlePct, th.bundlePct),
    },
    {
      key: 'creatorSold',
      label: 'Creator sold',
      value: risk.creatorSold ? 'Yes' : 'No',
      level: risk.creatorSold ? 'wait' : 'ok',
    },
  ];
  const flags = rows.filter((r) => r.level !== 'ok').length;
  return (
    <section className={cn('dg-risk', className)} aria-label="Risk">
      <header className="dg-risk__head">
        <span className="dg-risk__title">Risk</span>
        <span className={cn('dg-mark', flags > 0 && 'dg-tone--wait')}>
          [ {flags === 0 ? 'NO FLAGS' : `${flags} FLAG${flags > 1 ? 'S' : ''}`} ]
        </span>
      </header>
      <dl className="dg-risk__list">
        {rows.map((r) => (
          <div key={r.key} className={cn('dg-risk__row', `dg-risk__row--${r.level}`)}>
            <dt>
              {r.label}
              {hints?.[r.key] && (
                <Tooltip content={hints[r.key]}>
                  <button type="button" className="dg-risk__help" aria-label={`About ${r.label}`}>
                    <CircleHelp size={13} strokeWidth={1.5} aria-hidden />
                  </button>
                </Tooltip>
              )}
            </dt>
            <dd className="dg-mono">{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
