/**
 * Progress to graduation (P11 §3): the bar plus "{x} DEGEN in curve · {y}% to graduation"; after
 * graduation, the pool it moved into.
 */
import { DENOM } from '@degen/config';
import { links } from '@degen/sdk';
import type { CurveState } from '@degen/types';
import { ProgressBar, formatAmount, formatBps } from '@degen/ui';
import { useLaunchParams } from '../../hooks/useChainParams';
import { graduationTarget } from '../../lib/curve';

export function CurveProgress({ curve }: { curve: CurveState | null }) {
  const { params } = useLaunchParams();
  if (!curve) return null;
  const target = params ? graduationTarget(params.curve) : null;
  return (
    <div className="grid gap-2">
      <ProgressBar valueBps={curve.progressBps} complete={curve.complete} />
      {curve.complete ? (
        <p className="m-0 text-13 text-bone-dim">
          Graduated
          {curve.graduatedPoolId !== null && (
            <>
              {' into '}
              <a href={links().swap.pool(curve.graduatedPoolId)}>pool #{curve.graduatedPoolId}</a>
            </>
          )}
          .
        </p>
      ) : (
        <p className="m-0 text-13 text-bone-dim">
          <span className="dg-mono text-bone">
            {formatAmount(curve.rQuote, DENOM.exponent)} {DENOM.display}
          </span>{' '}
          in curve · <span className="dg-mono text-bone">{formatBps(curve.progressBps, 1)}</span> to
          graduation
          {target && (
            <span className="block text-12 text-bone-faint">
              Graduates at about {formatAmount(target, DENOM.exponent, { maxFrac: 0 })}{' '}
              {DENOM.display} in the curve.
            </span>
          )}
        </p>
      )}
    </div>
  );
}
