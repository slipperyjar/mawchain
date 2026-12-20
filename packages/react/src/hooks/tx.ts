import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { WalletError, type EncodeObject, type SendOptions, type TxResult } from '@degen/sdk';
import { useDegen, useWalletState } from '../context.tsx';
import { degenKeys } from '../keys.ts';

export type SendTxStatus = 'idle' | 'signing' | 'broadcasting' | 'pending' | 'success' | 'error';

export interface SendTxState {
  status: SendTxStatus;
  txHash: string | null;
  result: TxResult | null;
  error: Error | null;
}

const IDLE: SendTxState = { status: 'idle', txHash: null, result: null, error: null };

/**
 * Sends msgs with the connected wallet: `status` walks idle → signing → broadcasting → pending →
 * success | error. Balances, portfolio and activity of the sender are refetched after inclusion.
 * Rendering (toasts, explorer links) is up to the app via @degen/ui.
 */
export function useSendTx() {
  const { wallet } = useDegen();
  const state = useWalletState();
  const qc = useQueryClient();
  const [tx, setTx] = useState<SendTxState>(IDLE);
  const run = useRef(0);

  const send = useCallback(
    async (msgs: readonly EncodeObject[], opts: SendOptions = {}): Promise<TxResult> => {
      const signer = wallet.get().signer;
      const id = ++run.current;
      const update = (s: Partial<SendTxState>) => {
        if (run.current === id) setTx((prev) => ({ ...prev, ...s }));
      };
      if (!signer) {
        const error = new WalletError('NOT_CONNECTED', 'Connect a wallet first');
        update({ ...IDLE, status: 'error', error });
        throw error;
      }
      update({ ...IDLE, status: 'signing' });
      try {
        const result = await signer.signAndBroadcast(msgs, {
          ...opts,
          onStatus: (s, hash) => {
            update({ status: s, ...(hash ? { txHash: hash } : {}) });
            opts.onStatus?.(s, hash);
          },
        });
        update({
          status: opts.waitForInclusion === false ? 'pending' : 'success',
          txHash: result.txHash,
          result,
        });
        const address = (await signer.getAccount()).address;
        void qc.invalidateQueries({ queryKey: degenKeys.balancesOf(address) });
        void qc.invalidateQueries({ queryKey: degenKeys.balances(address) });
        void qc.invalidateQueries({ queryKey: degenKeys.portfolio(address) });
        void qc.invalidateQueries({ queryKey: degenKeys.activityOf(address) });
        return result;
      } catch (e) {
        const error = e instanceof Error ? e : new Error(String(e));
        update({ status: 'error', error });
        throw error;
      }
    },
    [wallet, qc],
  );
  const reset = useCallback(() => {
    run.current++;
    setTx(IDLE);
  }, []);
  return {
    ...tx,
    send,
    reset,
    canSend: state.status === 'connected',
    isBusy: tx.status === 'signing' || tx.status === 'broadcasting' || tx.status === 'pending',
  };
}
