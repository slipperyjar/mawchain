/**
 * Pulse token card (P13 §2): avatar, ticker, name, ticking age, mcap, volume, txns, holders, top 10
 * %, creator %, snipers, curve progress, social icons, DEV SOLD / BUNDLED / BOOSTED tags and the
 * one-click buy. The whole card opens the token page; the buy button and the links sit above it.
 */
import { memo, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import type { TokenWithStats } from '@degen/types';
import {
  Badge,
  Compact,
  ProgressBar,
  TimeAgo,
  TokenAvatar,
  cleanText,
  cn,
  formatCount,
  formatPct,
  riskLevel,
  type RiskLevel,
  type RiskThresholds,
} from '@degen/ui';
import { QuickBuy } from './QuickBuy';
import { Socials } from './Socials';

export interface PulseCardProps {
  token: TokenWithStats;
  preset: string;
  boosted: boolean;
  /** the trader's risk thresholds (warn level colours the numbers, bundle warn tags BUNDLED) */
  risk: RiskThresholds;
  isNew?: boolean;
  flash?: 'up' | 'down' | null;
}

const toneOf = (l: RiskLevel) => (l === 'ok' ? undefined : l);

function Stat({
  label,
  children,
  tone,
}: {
  label: string;
  children: ReactNode;
  tone?: 'wait' | 'down';
}) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span className="mark">{label}</span>
      <span
        className={cn(
          'font-mono text-12 tabular',
          tone === 'wait' && 'text-wait',
          tone === 'down' && 'text-down',
          !tone && 'text-bone',
        )}
      >
        {children}
      </span>
    </span>
  );
}

function PulseCardView({ token: t, preset, boosted, risk, isNew, flash }: PulseCardProps) {
  const s = t.stats;
  const ta = t.ta ?? '';
  const symbol = cleanText(t.symbol, 12) || '???';
  const name = cleanText(t.name, 32);
  const tx = s.txns.h24;
  const bundled = riskLevel(s.risk.bundlePct, risk.bundlePct) !== 'ok';
  return (
    <article
      className={cn(
        'pulse-card relative grid grid-cols-[44px_minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 border-b border-line px-3 py-2.5',
        isNew && 'pulse-card--new',
        flash === 'up' && 'pulse-card--flash-up',
        flash === 'down' && 'pulse-card--flash-down',
      )}
      data-testid="pulse-card"
      data-ta={ta}
    >
      <Link
        to="/t/$ta"
        params={{ ta }}
        className="absolute inset-0"
        aria-label={`${symbol} ${name}: open token`}
      />
      <TokenAvatar src={t.image} seed={ta} alt="" size={44} className="pulse-avatar row-span-3" />
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="font-ui text-14 font-semibold text-bone">{symbol}</span>
        <span className="truncate text-12 text-bone-dim">{name}</span>
        <TimeAgo ts={t.createdAt} className="ml-auto shrink-0 font-mono text-12 text-bone-dim" />
      </div>
      <div className="row-span-2 self-center">
        <QuickBuy token={{ ta, symbol, decimals: t.decimals }} preset={preset} source="pulse" />
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <Stat label="MC">
          <Compact value={s.mcapQuote} />
        </Stat>
        <Stat label="V">
          <Compact value={s.volumeQuote.h24} />
        </Stat>
        <Stat label="TX">
          <span className="text-up">{formatCount(tx.buys)}</span>/
          <span className="text-down">{formatCount(tx.sells)}</span>
        </Stat>
        <Stat label="H">{formatCount(s.holders)}</Stat>
      </div>
      <div className="col-start-2 col-end-4 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <Stat label="T10" tone={toneOf(riskLevel(s.risk.top10Pct, risk.top10Pct))}>
          {formatPct(s.risk.top10Pct, 0)}
        </Stat>
        <Stat label="DEV" tone={toneOf(riskLevel(s.risk.creatorPct, risk.creatorPct))}>
          {formatPct(s.risk.creatorPct, 0)}
        </Stat>
        <Stat label="SN" tone={toneOf(riskLevel(s.risk.snipersPct, risk.snipersPct))}>
          {formatCount(s.risk.snipers)}
        </Stat>
        <Socials socials={t.socials} />
        {s.risk.creatorSold && <Badge tone="down">DEV SOLD</Badge>}
        {bundled && <Badge tone="wait">BUNDLED</Badge>}
        {boosted && <Badge kind="BOOSTED" />}
      </div>
      {s.curve && !s.curve.complete && (
        <div className="col-start-2 col-end-4">
          <ProgressBar valueBps={s.curve.progressBps} size="sm" label="{pct}" />
        </div>
      )}
    </article>
  );
}

export const PulseCard = memo(PulseCardView);
