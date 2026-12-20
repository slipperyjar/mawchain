/**
 * Risk line of the token page (P13 §3), always on screen: creator %, top 10 %, snipers, insiders,
 * bundle, dev sold, coloured by the trader's thresholds (Settings → Risk line).
 */
import type { TokenRisk } from '@degen/types';
import { cn, formatCount, formatPct, riskLevel, type RiskLevel } from '@degen/ui';
import { useSettings } from '../../state/settings';

function Item({ label, value, level }: { label: string; value: string; level: RiskLevel }) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap" data-level={level}>
      <span className="mark">{label}</span>
      <span
        className={cn(
          'font-mono text-12 tabular',
          level === 'ok' && 'text-bone',
          level === 'wait' && 'text-wait',
          level === 'down' && 'text-down',
        )}
      >
        {value}
      </span>
    </span>
  );
}

export function RiskLine({ risk, className }: { risk: TokenRisk | null; className?: string }) {
  const th = useSettings((s) => s.prefs.risk);
  if (!risk) return null;
  const flags: Array<{ label: string; value: string; level: RiskLevel }> = [
    {
      label: 'Creator',
      value: formatPct(risk.creatorPct),
      level: riskLevel(risk.creatorPct, th.creatorPct),
    },
    {
      label: 'Top 10',
      value: formatPct(risk.top10Pct),
      level: riskLevel(risk.top10Pct, th.top10Pct),
    },
    {
      label: 'Snipers',
      value: `${formatCount(risk.snipers)} · ${formatPct(risk.snipersPct)}`,
      level: riskLevel(risk.snipersPct, th.snipersPct),
    },
    {
      label: 'Insiders',
      value: risk.insidersPct === null ? '—' : formatPct(risk.insidersPct),
      level: riskLevel(risk.insidersPct, th.insidersPct),
    },
    {
      label: 'Bundle',
      value: risk.bundlePct === null ? '—' : formatPct(risk.bundlePct),
      level: riskLevel(risk.bundlePct, th.bundlePct),
    },
    {
      label: 'Dev sold',
      value: risk.creatorSold ? 'Yes' : 'No',
      level: risk.creatorSold ? 'wait' : 'ok',
    },
  ];
  const n = flags.filter((f) => f.level !== 'ok').length;
  return (
    <div
      className={cn(
        'risk-line items-baseline border border-line bg-mud-900 px-3 py-1.5',
        className,
      )}
      role="group"
      aria-label={`Risk: ${n === 0 ? 'no flags' : `${n} flags`}`}
      data-testid="risk-line"
    >
      <span className={cn('mark', n > 0 && 'text-wait')}>
        [ {n === 0 ? 'NO FLAGS' : `${n} FLAG${n > 1 ? 'S' : ''}`} ]
      </span>
      {flags.map((f) => (
        <Item key={f.label} {...f} />
      ))}
    </div>
  );
}
