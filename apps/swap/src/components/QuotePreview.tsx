/**
 * Route preview (P10 §3): the route (curve or pool ids, multihop through DEGEN), expected and
 * min out (or max in), color-coded price impact, fees (pool and protocol; the curve fee on a
 * curve) and the network fee.
 */
import { Fragment } from 'react';
import { ChevronRight } from 'lucide-react';
import { DENOM } from '@degen/config';
import type { Quote } from '@degen/sdk';
import { MonoValue, Skeleton, formatAmount, formatBps, formatPrice } from '@degen/ui';
import { useTokenMeta } from '../hooks/useTokenMeta.ts';
import { impactTone } from '../lib/impact.ts';
import { ratioDec } from '../lib/price.ts';
import { displaySymbol, type SwapToken } from '../lib/tokens.ts';

function DenomSymbol({ denom }: { denom: string }) {
  const { token } = useTokenMeta(denom);
  return <>{displaySymbol(token ?? { denom, symbol: '…' })}</>;
}

function FeeAmount({ denom, amount }: { denom: string; amount: string }) {
  const { token } = useTokenMeta(denom);
  return (
    <span className="dg-mono">
      {formatAmount(amount, token?.decimals ?? 0)} {displaySymbol(token ?? { denom, symbol: '…' })}
    </span>
  );
}

export function RouteLine({ quote }: { quote: Quote }) {
  const denoms = [quote.route[0]?.denomIn ?? quote.denomIn, ...quote.route.map((h) => h.denomOut)];
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1" data-testid="route">
      {denoms.map((d, i) => {
        const hop = quote.route[i];
        return (
          <Fragment key={`${d}-${i}`}>
            <span className="font-mono text-bone">
              <DenomSymbol denom={d} />
            </span>
            {hop && (
              <span className="inline-flex items-center gap-1 text-bone-faint">
                <ChevronRight size={12} strokeWidth={1.5} aria-hidden />
                <span className="mark">
                  {hop.venue === 'curve'
                    ? 'curve'
                    : `pool #${hop.poolId} · ${formatBps(hop.feeBps, 2)}`}
                </span>
                <ChevronRight size={12} strokeWidth={1.5} aria-hidden />
              </span>
            )}
          </Fragment>
        );
      })}
    </span>
  );
}

export interface QuotePreviewProps {
  quote: Quote | null;
  tokenIn: SwapToken | null;
  tokenOut: SwapToken | null;
  gasFee: bigint | null;
  loading: boolean;
  error: string | null;
}

export function QuotePreview({
  quote,
  tokenIn,
  tokenOut,
  gasFee,
  loading,
  error,
}: QuotePreviewProps) {
  if (error) {
    return (
      <p className="dg-field__error m-0" role="alert">
        {error}
      </p>
    );
  }
  if (!quote) return loading ? <Skeleton height={120} /> : null;
  const decIn = tokenIn?.decimals ?? 0;
  const decOut = tokenOut?.decimals ?? 0;
  const symIn = displaySymbol(tokenIn);
  const symOut = displaySymbol(tokenOut);
  const rate = ratioDec(BigInt(quote.expectedOut), decOut, BigInt(quote.amountIn), decIn);
  const curveFee = quote.venue === 'curve';
  const curveFeeTotal = curveFee ? quote.fees.reduce((s, f) => s + BigInt(f.amount), 0n) : 0n;
  return (
    <dl
      className="dg-kv dg-trade__preview"
      aria-live="polite"
      aria-busy={loading}
      data-testid="quote-preview"
      data-venue={quote.venue}
      data-amount-in={quote.amountIn}
      style={{ opacity: loading ? 0.6 : 1 }}
    >
      <div className="dg-kv__row">
        <dt>Route</dt>
        <dd>
          <RouteLine quote={quote} />
        </dd>
      </div>
      <div className="dg-kv__row">
        <dt>Rate</dt>
        <dd className="dg-mono">
          1 {symIn} = {formatPrice(rate)} {symOut}
        </dd>
      </div>
      <div className="dg-kv__row">
        <dt>Expected</dt>
        <dd className="dg-mono" data-testid="expected-out" data-value={quote.expectedOut}>
          {formatAmount(quote.expectedOut, decOut)} {symOut}
        </dd>
      </div>
      {quote.side === 'exactIn' ? (
        <div className="dg-kv__row">
          <dt>Min received</dt>
          <dd className="dg-mono" data-testid="min-out" data-value={quote.minOut}>
            {formatAmount(quote.minOut, decOut)} {symOut}
          </dd>
        </div>
      ) : (
        <div className="dg-kv__row">
          <dt>Max sold</dt>
          <dd className="dg-mono" data-testid="max-in" data-value={quote.maxIn}>
            {formatAmount(quote.maxIn, decIn)} {symIn}
          </dd>
        </div>
      )}
      <div className="dg-kv__row">
        <dt>Price impact</dt>
        <dd>
          <MonoValue tone={impactTone(quote.priceImpactBps)} data-testid="impact">
            {formatBps(quote.priceImpactBps, 2)}
          </MonoValue>
        </dd>
      </div>
      {curveFee ? (
        <div className="dg-kv__row">
          <dt>Curve fee {formatBps(quote.route[0]?.feeBps ?? 0, 1)}</dt>
          <dd>
            <FeeAmount denom={DENOM.base} amount={curveFeeTotal.toString()} />
          </dd>
        </div>
      ) : (
        quote.fees.map((f, i) => (
          <div className="dg-kv__row" key={`${f.kind}-${f.denom}-${i}`}>
            <dt>{f.kind === 'lp' ? 'Pool fee (LPs)' : 'Protocol fee'}</dt>
            <dd>
              <FeeAmount denom={f.denom} amount={f.amount} />
            </dd>
          </div>
        ))
      )}
      {gasFee !== null && (
        <div className="dg-kv__row dg-kv__row--faint">
          <dt>Network fee</dt>
          <dd className="dg-mono">
            ≈ {formatAmount(gasFee, DENOM.exponent)} {DENOM.display}
          </dd>
        </div>
      )}
      {quote.completesCurve && (
        <div className="dg-kv__row">
          <dt>Graduation</dt>
          <dd className="text-chem">This buy completes the curve: the coin graduates</dd>
        </div>
      )}
    </dl>
  );
}
