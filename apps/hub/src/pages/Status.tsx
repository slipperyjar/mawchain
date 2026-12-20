/** `/status` (P16 §1): live health of every public service + the incident log from status.json. */
import { formatHeight } from '@degen/sdk/core';
import {
  Badge,
  Eyebrow,
  GlassBackdrop,
  GlassCard,
  LiveDot,
  TimeAgo,
  type BadgeTone,
  type LiveStatus,
} from '@degen/ui';
import { CircleAlert, CircleCheck, CircleDashed, CircleMinus, CircleX } from 'lucide-react';
import incidentsFile from '../../status.json';
import { useSocketStatus } from '../data/hub-context.tsx';
import { HubShell } from '../shell/HubShell.tsx';
import {
  isOpen,
  parseIncidents,
  type Incident,
  type IncidentImpact,
  type IncidentStatus,
} from '../status/incidents.ts';
import { OVERALL_TEXT, overall, type RowState, type StatusRow } from '../status/model.ts';
import { POLL_MS, useProbes } from '../status/useProbes.ts';

export const INCIDENTS = parseIncidents(incidentsFile);

const STATE_LABEL: Record<RowState, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  down: 'Down',
  'not-launched': 'Not launched',
  checking: 'Checking',
};

const STATE_TONE: Record<RowState, BadgeTone> = {
  operational: 'up',
  degraded: 'wait',
  down: 'down',
  'not-launched': 'khaki',
  checking: 'khaki',
};

const IMPACT_TONE: Record<IncidentImpact, BadgeTone> = {
  minor: 'wait',
  major: 'down',
  critical: 'down',
};

const UPDATE_LABEL: Record<IncidentStatus, string> = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
};

const COMPONENT_LABEL: Record<Incident['components'][number], string> = {
  rpc: 'RPC',
  rest: 'REST',
  api: 'API',
  faucet: 'Faucet',
  bridge: 'Bridge',
  apps: 'Apps',
};

const utc = (iso: string) => `${new Date(iso).toISOString().replace('T', ' ').slice(0, 16)} UTC`;

function StateIcon({ state }: { state: RowState }) {
  const p = { size: 18, strokeWidth: 1.5, 'aria-hidden': true } as const;
  if (state === 'operational') return <CircleCheck {...p} />;
  if (state === 'degraded') return <CircleAlert {...p} />;
  if (state === 'down') return <CircleX {...p} />;
  if (state === 'not-launched') return <CircleMinus {...p} />;
  return <CircleDashed {...p} />;
}

function Row({ row }: { row: StatusRow }) {
  return (
    <li className={`hub-srow hub-srow--${row.state}`}>
      <span className="hub-srow__icon">
        <StateIcon state={row.state} />
      </span>
      <span className="hub-srow__name">
        <span className="hub-srow__label">{row.label}</span>
        <span className="hub-srow__detail">{row.detail}</span>
      </span>
      <span className="hub-srow__metrics">
        {row.height !== null && <span>#{formatHeight(row.height)}</span>}
        {row.lag !== null && <span>lag {row.lag}</span>}
        {row.latencyMs !== null && <span>{row.latencyMs} ms</span>}
      </span>
      <span className="hub-srow__state">
        <Badge tone={STATE_TONE[row.state]}>{STATE_LABEL[row.state]}</Badge>
      </span>
    </li>
  );
}

function IncidentCard({ inc }: { inc: Incident }) {
  return (
    <li>
      <GlassCard
        as="article"
        strong={isOpen(inc)}
        title={inc.title}
        actions={
          <Badge tone={IMPACT_TONE[inc.impact]}>
            {inc.impact} · {inc.components.map((c) => COMPONENT_LABEL[c]).join(', ')}
          </Badge>
        }
        className={`hub-incident hub-incident--${inc.impact}`}
      >
        <p className="hub-incident__when">
          {utc(inc.startedAt)}
          {inc.resolvedAt ? ` → ${utc(inc.resolvedAt)}` : ' → ongoing'}
        </p>
        <ol className="hub-incident__updates">
          {inc.updates.map((u) => (
            <li key={u.at + u.status}>
              <span className="hub-incident__head">
                <Badge tone={u.status === 'resolved' ? 'up' : 'khaki'}>
                  {UPDATE_LABEL[u.status]}
                </Badge>
                <span className="hub-incident__at">{u.at.replace('T', ' ').slice(0, 16)}</span>
              </span>
              <p className="hub-incident__text">{u.text}</p>
            </li>
          ))}
        </ol>
      </GlassCard>
    </li>
  );
}

function wsLive(s: ReturnType<typeof useSocketStatus>): LiveStatus {
  return s === 'reconnecting' ? 'reconnecting' : s === 'closed' ? 'offline' : 'live';
}

function StatusContent() {
  const { rows, checkedAt, fetching } = useProbes();
  const verdict = overall(rows);
  const socket = useSocketStatus();
  const open = INCIDENTS.filter(isOpen);
  return (
    <div className="hub-page">
      <header className="hub-page__head">
        <GlassBackdrop variant="page" />
        <Eyebrow>Status</Eyebrow>
        <h1 className="hub-page__title">Network status</h1>
        <p className={`hub-verdict hub-verdict--${verdict}`} role="status">
          {OVERALL_TEXT[verdict]}
        </p>
        <p className="hub-muted hub-page__meta">
          Polled every {POLL_MS / 1000} s from your browser.{' '}
          {checkedAt !== null ? (
            <>
              Last check <TimeAgo ts={checkedAt} suffix=" ago" />
              {fetching && ' · checking…'}
            </>
          ) : (
            'First check in progress.'
          )}
        </p>
      </header>
      {open.length > 0 && (
        <section aria-labelledby="open-title" className="hub-page__block">
          <h2 id="open-title" className="hub-page__h2">
            Active incidents
          </h2>
          <ul className="hub-incidents">
            {open.map((i) => (
              <IncidentCard key={i.id} inc={i} />
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="services-title" className="hub-page__block">
        <h2 id="services-title" className="hub-page__h2">
          Services
        </h2>
        <ul className="hub-srows">
          {rows.map((r) => (
            <Row key={r.id} row={r} />
          ))}
          <li className="hub-srow hub-srow--ws">
            <span className="hub-srow__icon">
              <LiveDot status={wsLive(socket)} />
            </span>
            <span className="hub-srow__name">
              <span className="hub-srow__label">Live feed (WebSocket)</span>
              <span className="hub-srow__detail">{socket === 'open' ? 'streaming' : socket}</span>
            </span>
            <span className="hub-srow__metrics" />
            <span className="hub-srow__state">
              <Badge tone={socket === 'open' ? 'up' : 'wait'}>
                {socket === 'open'
                  ? 'Operational'
                  : socket === 'reconnecting'
                    ? 'Reconnecting'
                    : 'Connecting'}
              </Badge>
            </span>
          </li>
        </ul>
      </section>
      <section aria-labelledby="history-title" className="hub-page__block">
        <h2 id="history-title" className="hub-page__h2">
          Incident history
        </h2>
        {INCIDENTS.filter((i) => !isOpen(i)).length === 0 ? (
          <p className="hub-muted">No incidents recorded.</p>
        ) : (
          <ul className="hub-incidents">
            {INCIDENTS.filter((i) => !isOpen(i)).map((i) => (
              <IncidentCard key={i.id} inc={i} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function Status() {
  return (
    <HubShell page="status">
      <StatusContent />
    </HubShell>
  );
}
