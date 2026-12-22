/**
 * Creator rewards (P11 §3): the creator's share of curve trade fees, read from the chain, claimed
 * with `MsgClaimCreatorFees`. Shown only to the creator.
 */
import { DENOM } from '@degen/config';
import { useSendTx } from '@degen/react';
import { TxError, msgs } from '@degen/sdk';
import { Button, MonoValue, GlassCard, formatAmount, txToast } from '@degen/ui';
import { useQueryClient } from '@tanstack/react-query';
import { chainCurveKey } from '../../hooks/useChainCurve';
import { humanizeError } from '../../lib/errors';

export function CreatorFees({
  ta,
  creator,
  accrued,
}: {
  ta: string;
  creator: string;
  /** udegen not claimed yet (chain) */
  accrued: string;
}) {
  const tx = useSendTx();
  const qc = useQueryClient();
  const nothing = BigInt(accrued || '0') <= 0n;

  const claim = async () => {
    const t = txToast.pending({ description: 'Claiming creator fees' });
    try {
      const r = await tx.send([msgs.launchpad.claimCreatorFees({ creator, ta })]);
      t.confirmed({ height: r.height ?? 0, hash: r.txHash });
    } catch (e) {
      t.failed({ ...humanizeError(e), hash: e instanceof TxError ? e.txHash : null });
    } finally {
      void qc.invalidateQueries({ queryKey: chainCurveKey(ta) });
    }
  };

  return (
    <GlassCard title="Creator fees" marking="DEV">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-14 text-bone-dim">
          <MonoValue roll className="text-18 text-bone">
            {formatAmount(accrued || '0', DENOM.exponent)}
          </MonoValue>{' '}
          {DENOM.display} accrued
        </p>
        <Button
          variant="primary"
          onClick={() => void claim()}
          loading={tx.isBusy}
          disabled={nothing}
        >
          {nothing ? 'Nothing to claim yet' : 'Claim'}
        </Button>
      </div>
      <p className="m-0 mt-2 text-13 text-bone-faint">
        Your share of the curve trade fee, paid in {DENOM.display}.
      </p>
    </GlassCard>
  );
}
