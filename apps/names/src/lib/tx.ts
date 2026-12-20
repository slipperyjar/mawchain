/**
 * Sending names transactions: the connected wallet signs (keys never leave it), the memo carries
 * `degen:app=names;v=1` (DegenProvider appId), and a tx toast walks Pending… → Confirmed in block N
 * | Failed: {humanized} (03 §8.6). The chain decides prices; the app only sends intent.
 */
import { useSendTx } from '@degen/react';
import { TxError, WalletError, type EncodeObject, type TxResult } from '@degen/sdk';
import { txToast, type Humanized } from '@degen/ui';
import { useCallback } from 'react';

export function humanizeError(e: unknown): Humanized {
  if (e instanceof TxError) return { title: e.title, hint: e.hint || null };
  if (e instanceof WalletError) {
    if (e.code === 'REJECTED') return { title: 'Rejected in the wallet', hint: null };
    if (e.code === 'NOT_CONNECTED') return { title: 'Connect a wallet first', hint: null };
    return { title: e.message, hint: null };
  }
  if (e instanceof Error)
    return { title: e.message.slice(0, 140) || 'Something went wrong', hint: null };
  return { title: 'Something went wrong', hint: null };
}

export function useNamesTx() {
  const tx = useSendTx();
  const { send } = tx;
  const run = useCallback(
    async (msgs: readonly EncodeObject[], title: string): Promise<TxResult | null> => {
      const t = txToast.pending({ title });
      try {
        const r = await send(msgs);
        if (r.code === 0 && r.height !== null) {
          t.confirmed({ height: r.height, hash: r.txHash });
          return r;
        }
        t.failed({ title: `code ${r.code}`, hint: r.rawLog.slice(0, 140), hash: r.txHash });
        return null;
      } catch (e) {
        t.failed({ ...humanizeError(e), hash: e instanceof TxError ? e.txHash : null });
        return null;
      }
    },
    [send],
  );
  return { ...tx, run };
}
