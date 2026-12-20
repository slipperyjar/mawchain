/**
 * Signs and broadcasts Market messages with the shared tx toasts (03 §8.6): `Pending…` →
 * `Confirmed in block N` or `Failed: {humanized}`; the queries touched by the action are
 * invalidated either way (the indexer follows over WS within a block or two).
 */
import { useDegen, useSendTx } from '@degen/react';
import { TxError, type EncodeObject, type TxResult } from '@degen/sdk';
import { txToast } from '@degen/ui';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback } from 'react';
import { humanizeError } from '../lib/errors';
import { nftKeys } from './keys';

export interface TxActionOptions {
  /** what is happening, e.g. "Listing LOT #12" */
  description: string;
  /** extra queries to refetch after the tx (the wallet's and the collection's always are) */
  invalidate?: QueryKey[];
  collection?: string;
}

export function useTxAction() {
  const tx = useSendTx();
  const qc = useQueryClient();
  const { wallet } = useDegen();
  const run = useCallback(
    async (msgs: readonly EncodeObject[], o: TxActionOptions): Promise<TxResult> => {
      const t = txToast.pending({ description: o.description });
      try {
        const r = await tx.send(msgs);
        t.confirmed({ height: r.height ?? 0, hash: r.txHash });
        return r;
      } catch (e) {
        t.failed({ ...humanizeError(e), hash: e instanceof TxError ? e.txHash : null });
        throw e;
      } finally {
        const me = wallet.get().account?.address;
        const keys: QueryKey[] = [...(o.invalidate ?? [])];
        if (me) keys.push(nftKeys.wallet(me));
        if (o.collection) {
          keys.push(
            nftKeys.chainCollection(o.collection),
            nftKeys.itemsOf(o.collection),
            nftKeys.offers(o.collection),
            nftKeys.activityOf(o.collection),
            ['degen', 'nftCollection', o.collection],
            ['degen', 'nftItems', o.collection],
          );
        }
        for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
      }
    },
    [tx, qc, wallet],
  );
  return { run, busy: tx.isBusy, canSend: tx.canSend, status: tx.status };
}
