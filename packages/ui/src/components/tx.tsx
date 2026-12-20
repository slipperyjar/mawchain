import { DENOM } from '@degen/config';
import type { Amount as AmountT, Denom } from '@degen/types';
import { AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { formatAmount, formatHeight, shortHash } from '../lib/format';
import { links } from '../lib/links';
import { cleanMultiline } from '../lib/sanitize';
import { playSound } from '../lib/sound';
import { Badge, EmptyState, ErrorState, SkeletonText } from './feedback';
import { toast } from './toast';

// ---------------------------------------------------------------------------------------------
// Tx toasts (03 §8.6): Pending… → Confirmed in block N | Failed: {humanized}

export interface Humanized {
  title: string;
  hint?: string | null;
}

export interface TxToastHandle {
  id: string;
  confirmed: (r: { height: number; hash: string }) => void;
  failed: (e: Humanized & { hash?: string | null }) => void;
}

function scanAction(hash?: string | null) {
  return hash
    ? { label: `View ${shortHash(hash)} in Scan`, href: links().scan.tx(hash) }
    : undefined;
}

export const txToast = {
  /** Opens a sticky `Pending…` toast (amber) and returns a handle to resolve it. */
  pending(opts: { title?: ReactNode; description?: ReactNode } = {}): TxToastHandle {
    const id = toast.pending(opts.title ?? 'Pending…', {
      description: opts.description,
      mark: '[ TX ]',
    });
    return {
      id,
      confirmed: ({ height, hash }) => {
        playSound('click');
        toast.update(id, {
          kind: 'success',
          title: `Confirmed in block ${formatHeight(height)}`,
          description: undefined,
          action: scanAction(hash),
        });
      },
      failed: ({ title, hint, hash }) => {
        toast.update(id, {
          kind: 'error',
          title: `Failed: ${title}`,
          description: hint ?? undefined,
          action: scanAction(hash),
        });
      },
    };
  },

  /**
   * Tracks a broadcast promise (provider `signAndBroadcast` shape, 02 §5). `code !== 0` or a rejection
   * becomes `Failed: …` via `humanize` (SDK `errors.humanize`, 02 §10).
   */
  async track<
    R extends { txHash: string; code: number; height: number | null; rawLog?: string | null },
  >(
    promise: Promise<R>,
    opts: { title?: ReactNode; humanize: (r: R | unknown) => Humanized },
  ): Promise<R> {
    const t = txToast.pending({ title: opts.title });
    try {
      const r = await promise;
      if (r.code === 0 && r.height !== null) t.confirmed({ height: r.height, hash: r.txHash });
      else t.failed({ ...opts.humanize(r), hash: r.txHash });
      return r;
    } catch (err) {
      t.failed(opts.humanize(err));
      throw err;
    }
  },
};

// ---------------------------------------------------------------------------------------------
// TxReview

export type MsgRisk = 'low' | 'medium' | 'high' | 'unknown';

/** One decoded message (shape produced by SDK `decode`, P05). */
export interface DecodedMsg {
  typeUrl: string;
  /** human title, e.g. "Buy on curve"; null when the type is unknown */
  title: string | null;
  risk: MsgRisk;
  fields: Array<{ label: string; value: ReactNode }>;
}

export interface TxReviewProps {
  messages: DecodedMsg[] | null | undefined;
  fee?: { amount: AmountT; denom?: Denom; gas?: string } | null;
  memo?: string | null;
  loading?: boolean;
  error?: string | null;
  className?: string;
}

const RISK_LABEL: Record<MsgRisk, string> = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
  unknown: 'UNKNOWN',
};

/** Human-readable list of what a tx does; unknown types get a red «Unknown message» (02 §5). */
export function TxReview({ messages, fee, memo, loading, error, className }: TxReviewProps) {
  if (error) return <ErrorState compact title="Cannot decode" message={error} />;
  if (!messages) return loading ? <SkeletonText lines={4} /> : null;
  if (messages.length === 0) return <EmptyState compact phrase="Nothing to sign." />;
  return (
    <div className={cn('dg-txreview', className)}>
      <ol className="dg-txreview__list">
        {messages.map((m, i) => {
          const unknown = m.risk === 'unknown' || m.title === null;
          return (
            <li
              key={`${m.typeUrl}-${i}`}
              className={cn(
                'dg-txreview__msg',
                `dg-txreview__msg--${unknown ? 'unknown' : m.risk}`,
              )}
            >
              <div className="dg-txreview__head">
                <span className="dg-mark">MSG {String(i + 1).padStart(2, '0')}</span>
                <span className="dg-txreview__title">{unknown ? 'Unknown message' : m.title}</span>
                <span
                  className={cn(
                    'dg-txreview__risk',
                    `dg-txreview__risk--${unknown ? 'unknown' : m.risk}`,
                  )}
                >
                  {RISK_LABEL[unknown ? 'unknown' : m.risk]}
                </span>
              </div>
              {unknown && (
                <p className="dg-txreview__warn" role="alert">
                  <AlertTriangle size={14} strokeWidth={1.5} aria-hidden /> This message type is not
                  recognised. Sign only if you trust the site.
                </p>
              )}
              <dl className="dg-kv">
                {m.fields.map((f) => (
                  <div key={f.label} className="dg-kv__row">
                    <dt>{f.label}</dt>
                    <dd>{f.value}</dd>
                  </div>
                ))}
                <div className="dg-kv__row dg-kv__row--faint">
                  <dt>Type</dt>
                  <dd className="dg-mono">{m.typeUrl}</dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ol>
      <dl className="dg-kv dg-txreview__meta">
        {fee && (
          <div className="dg-kv__row">
            <dt>Network fee</dt>
            <dd className="dg-mono">
              {(fee.denom ?? DENOM.base) === DENOM.base
                ? `${formatAmount(fee.amount, DENOM.exponent)} ${DENOM.display}`
                : `${fee.amount} ${fee.denom}`}
              {fee.gas && <span className="dg-tone--faint"> · gas {fee.gas}</span>}
            </dd>
          </div>
        )}
        <div className="dg-kv__row">
          <dt>Memo</dt>
          <dd className="dg-mono dg-txreview__memo">
            {memo ? cleanMultiline(memo, 256) : <span className="dg-tone--faint">—</span>}
          </dd>
        </div>
      </dl>
      <Badge kind="TESTNET" />
    </div>
  );
}
