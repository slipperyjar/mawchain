/** Transfer preview: amount to receive, fee, limits, expected time, who attests (P14 §6). */
import { Amount, Badge, Skeleton } from '@degen/ui';
import type { BridgeForm } from '../hooks/useBridgeForm.ts';
import { formatEta, formatWait } from '../lib/eta.ts';
import { DEGEN_NAME } from '../lib/networks.ts';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bridge-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Preview({ f }: { f: BridgeForm }) {
  const a = f.asset;
  const c = f.chain;
  if (!a || !c) return null;
  const receive = f.amount.ok ? f.amount.amount : null;
  const l = f.limits;
  const target = f.dir === 'in' ? DEGEN_NAME : c.name;
  return (
    <dl className="bridge-preview" aria-label="Transfer preview">
      <Row label={`You receive on ${target}`}>
        {receive !== null ? (
          <span className="inline-flex items-center gap-1">
            <Amount value={receive} decimals={a.decimals} symbol={a.symbol} />
            {f.dir === 'in' && <Badge kind="BRIDGED" />}
          </span>
        ) : (
          <span className="bridge-dim">—</span>
        )}
      </Row>
      <Row label="Bridge fee">None on the testnet</Row>
      <Row label="Network fee">
        {f.dir === 'in' ? `Paid in ${c.nativeSymbol} on ${c.name}` : `Paid in ${DEGEN_NAME}`}
      </Row>
      <Row label="Per transfer">
        {f.limitsLoading ? (
          <Skeleton width={120} />
        ) : l ? (
          <span>
            <Amount value={l.min} decimals={a.decimals} symbol={null} /> –{' '}
            <Amount value={l.maxPerTx} decimals={a.decimals} symbol={a.symbol} />
          </span>
        ) : (
          <span className="bridge-dim">Not listed on the chain</span>
        )}
      </Row>
      <Row label="Left today">
        {l && l.remaining !== null ? (
          <span>
            <Amount value={l.remaining} decimals={a.decimals} symbol={null} /> /{' '}
            <Amount value={l.dailyLimit} decimals={a.decimals} symbol={a.symbol} />
            {l.nextRelease !== null && l.remaining < l.dailyLimit && (
              <span className="bridge-dim">
                {' '}
                · more room {formatWait(l.nextRelease - Date.now())}
              </span>
            )}
          </span>
        ) : (
          <span className="bridge-dim">—</span>
        )}
      </Row>
      <Row label="Expected time">{f.etaMs !== null ? `${formatEta(f.etaMs)} (estimate)` : '—'}</Row>
      {f.threshold !== null && f.attesters !== null && (
        <Row label="Attested by">
          {f.threshold} of {f.attesters} attesters
        </Row>
      )}
      {f.amount.ok && f.amount.warning && (
        <p role="note" className="bridge-warn">
          {f.amount.warning}
        </p>
      )}
    </dl>
  );
}
