/**
 * The wallet's own transactions (Send, Swap, Stake, Names): build → review (decode, simulation,
 * risk) → sign → result. The engine holds the prepared tx; the screen only keeps its id.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, XCircle } from 'lucide-react';
import { toEncodeObjectJson, type EncodeObject } from '@degen/sdk';
import { Button, NotchedCard, createLinks, playSound, shortHash } from '@degen/ui';
import type { PreparedTxView, TxOutcome } from '../backend.ts';
import { TxDetails, needsAck, Notice } from './components.tsx';
import { errorText, useBackend, useView } from './context.tsx';

export type FlowState =
  | { step: 'edit' }
  | { step: 'preparing' }
  | { step: 'review'; prepared: PreparedTxView }
  | { step: 'signing'; prepared: PreparedTxView }
  | { step: 'done'; outcome: TxOutcome }
  | { step: 'failed'; message: string };

export function useTxFlow() {
  const backend = useBackend();
  const qc = useQueryClient();
  const [state, setState] = useState<FlowState>({ step: 'edit' });
  const [error, setError] = useState<string | null>(null);
  const preparedId = useRef<string | null>(null);

  const discard = useCallback(() => {
    if (preparedId.current) void backend.discardTx(preparedId.current).catch(() => undefined);
    preparedId.current = null;
  }, [backend]);

  useEffect(() => discard, [discard]);

  const prepare = useCallback(
    async (msgs: EncodeObject[], memo?: string) => {
      setError(null);
      setState({ step: 'preparing' });
      try {
        const prepared = await backend.prepareTx({ msgs: msgs.map(toEncodeObjectJson), memo });
        preparedId.current = prepared.id;
        setState({ step: 'review', prepared });
      } catch (e) {
        setError(errorText(e));
        setState({ step: 'edit' });
      }
    },
    [backend],
  );

  const sign = useCallback(async () => {
    if (state.step !== 'review') return;
    const prepared = state.prepared;
    setState({ step: 'signing', prepared });
    try {
      const outcome = await backend.executeTx(prepared.id);
      preparedId.current = null;
      playSound('click');
      setState({ step: 'done', outcome });
      void qc.invalidateQueries();
    } catch (e) {
      preparedId.current = null;
      setState({ step: 'failed', message: errorText(e) });
    }
  }, [backend, qc, state]);

  const back = useCallback(() => {
    discard();
    setState({ step: 'edit' });
  }, [discard]);

  return { state, error, setError, prepare, sign, back, reset: back };
}

/** Review screen of a prepared tx with the confirm button. */
export function ReviewStep({
  prepared,
  signing,
  confirmLabel,
  onConfirm,
  onBack,
}: {
  prepared: PreparedTxView;
  signing: boolean;
  confirmLabel: string;
  onConfirm: () => void;
  onBack: () => void;
}) {
  const [ack, setAck] = useState(false);
  const blocked = prepared.simulateError !== null;
  return (
    <div className="wl-stack" data-testid="tx-review">
      <TxDetails prepared={prepared} acknowledged={ack} onAcknowledge={setAck} />
      {blocked && (
        <Notice tone="danger" title="This transaction would fail">
          Fix the inputs and review again.
        </Notice>
      )}
      <div className="wl-actions">
        <Button variant="ghost" onClick={onBack} disabled={signing}>
          Back
        </Button>
        <Button
          variant="primary"
          onClick={onConfirm}
          loading={signing}
          disabled={blocked || needsAck(prepared.assessment, ack)}
          data-testid="tx-confirm"
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}

/** Result of a signed tx with the Scan link. */
export function TxResult({
  outcome,
  onDone,
  doneLabel = 'Done',
}: {
  outcome: TxOutcome;
  onDone: () => void;
  doneLabel?: string;
}) {
  const view = useView();
  const links = createLinks(view.network.env);
  const ok = outcome.code === 0;
  return (
    <NotchedCard strong className="wl-result" data-testid="tx-result">
      <div className="wl-result__icon">
        {ok ? (
          <CheckCircle2 size={32} strokeWidth={1.5} className="dg-tone--up" aria-hidden />
        ) : (
          <XCircle size={32} strokeWidth={1.5} className="dg-tone--down" aria-hidden />
        )}
      </div>
      <p className="wl-result__title">
        {ok
          ? outcome.height
            ? `Confirmed in block ${outcome.height}`
            : 'Sent to the network'
          : 'Failed on chain'}
      </p>
      {!ok && outcome.rawLog && <p className="wl-muted wl-break">{outcome.rawLog}</p>}
      <a
        className="wl-link dg-mono"
        href={links.scan.tx(outcome.txHash)}
        target="_blank"
        rel="noopener noreferrer"
      >
        {shortHash(outcome.txHash)} in Scan
      </a>
      <Button variant="secondary" block onClick={onDone}>
        {doneLabel}
      </Button>
    </NotchedCard>
  );
}

/** Renders the review/result steps of a flow; `edit` renders `children`. */
export function FlowSteps({
  flow,
  confirmLabel,
  children,
  onDone,
}: {
  flow: ReturnType<typeof useTxFlow>;
  confirmLabel: string;
  children: ReactNode;
  onDone?: () => void;
}) {
  const s = flow.state;
  if (s.step === 'review' || s.step === 'signing') {
    return (
      <ReviewStep
        prepared={s.prepared}
        signing={s.step === 'signing'}
        confirmLabel={confirmLabel}
        onConfirm={() => void flow.sign()}
        onBack={flow.back}
      />
    );
  }
  if (s.step === 'done') {
    return (
      <TxResult
        outcome={s.outcome}
        onDone={() => {
          flow.reset();
          onDone?.();
        }}
      />
    );
  }
  if (s.step === 'failed') {
    return (
      <div className="wl-stack">
        <Notice tone="danger" title="Transaction failed">
          {s.message}
        </Notice>
        <Button variant="secondary" onClick={flow.reset}>
          Back
        </Button>
      </div>
    );
  }
  return (
    <>
      {flow.error && (
        <Notice tone="danger" title="Cannot prepare this transaction">
          {flow.error}
        </Notice>
      )}
      {children}
    </>
  );
}
