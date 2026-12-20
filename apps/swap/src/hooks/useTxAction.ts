/**
 * One signed action of the pool screens (add / remove liquidity, create pool): pending toast,
 * wallet signature, inclusion, then a confirmed or failed toast with the humanized error (01 §12).
 * The swap card has its own flow (`useSwapController`) because it re-checks reserves first.
 */
import { useState } from 'react';
import { useSendTx } from '@degen/react';
import { TxError, type EncodeObject, type TxResult } from '@degen/sdk';
import { txToast } from '@degen/ui';
import { humanizeError } from '../lib/errors.ts';
import { BUSY_LABEL, type TxPhase } from '../lib/swap-state.ts';

export interface TxActionOptions {
  description: string;
  gasHint?: string;
  onConfirmed?: (res: TxResult) => void;
  onFailed?: (e: unknown) => void;
}

export function useTxAction() {
  const sendTx = useSendTx();
  const [phase, setPhase] = useState<TxPhase>('idle');

  const run = async (msgs: readonly EncodeObject[], opts: TxActionOptions): Promise<boolean> => {
    if (phase !== 'idle') return false;
    setPhase('signing');
    const t = txToast.pending({ description: opts.description });
    try {
      const res = await sendTx.send(msgs, {
        gasHint: opts.gasHint,
        onStatus: (s) =>
          setPhase(s === 'signing' ? 'signing' : s === 'broadcasting' ? 'broadcasting' : 'pending'),
      });
      t.confirmed({ height: res.height ?? 0, hash: res.txHash });
      opts.onConfirmed?.(res);
      return true;
    } catch (e) {
      t.failed({ ...humanizeError(e), hash: e instanceof TxError ? e.txHash : null });
      opts.onFailed?.(e);
      return false;
    } finally {
      setPhase('idle');
    }
  };

  return {
    phase,
    busy: phase !== 'idle',
    label: phase === 'idle' ? null : BUSY_LABEL[phase],
    run,
  };
}
