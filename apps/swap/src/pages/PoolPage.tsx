/**
 * `/pool/$id` — one pool (P10 §4): reserves and price (live over `pool:{id}`), the pool's own
 * candles and trades (the indexer keeps them for pools with a DEGEN side), the wallet's position
 * with an estimate of earned fees, and the add / remove forms. Graduated pools say that their LP
 * was burned: that liquidity can never be pulled.
 */
import { useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, ExternalLink } from 'lucide-react';
import { useDegen, usePool, useTrades, useWalletState } from '@degen/react';
import { ApiError, links, taFromDenom } from '@degen/sdk';
import type { Pool, Timeframe } from '@degen/types';
import {
  Amount,
  Badge,
  CandleChart,
  Compact,
  EmptyState,
  ErrorState,
  Eyebrow,
  MonoValue,
  NotchedCard,
  Skeleton,
  TradeFeed,
  formatBps,
  formatPct,
  formatPrice,
  type ChartMode,
} from '@degen/ui';
import { BRAND, DENOM } from '@degen/config';
import { ExternalButton, RouteButton } from '../components/LinkButton.tsx';
import { LiquidityPanel } from '../components/LiquidityPanel.tsx';
import { PairLabel, orderedPair } from '../components/PairLabel.tsx';
import { usePoolPosition } from '../hooks/usePoolPosition.ts';
import { useTokenMeta } from '../hooks/useTokenMeta.ts';
import { humanizeError } from '../lib/errors.ts';
import { spotPrice0In1 } from '../lib/price.ts';
import { displaySymbol, isNative, type SwapToken } from '../lib/tokens.ts';

export const GRADUATED_NOTE = 'LP burned at graduation: this liquidity is permanent.';

const POOL_CANDLES_REFRESH_MS = 15_000;

export function PoolPage() {
  const { id: raw } = useParams({ from: '/pool/$id' });
  const id = /^\d{1,18}$/.test(raw) ? Number(raw) : null;
  const pool = usePool(id);

  if (id === null || (pool.error instanceof ApiError && pool.error.status === 404)) {
    return (
      <div className="swap-page swap-page--narrow">
        <NotchedCard title="Pool not found">
          <EmptyState
            phrase="No pool with this number."
            hint="Check the pool number or pick one from the list."
            action={<RouteButton to="/pools">All pools</RouteButton>}
          />
        </NotchedCard>
      </div>
    );
  }
  if (pool.isError) {
    return (
      <div className="swap-page swap-page--narrow">
        <ErrorState
          message={humanizeError(pool.error).title}
          onRetry={() => void pool.refetch()}
          retrying={pool.isFetching}
        />
      </div>
    );
  }
  if (!pool.pool) {
    return (
      <div className="swap-page swap-page--wide">
        <Skeleton height={56} />
        <Skeleton height={360} />
      </div>
    );
  }
  return <PoolView pool={pool.pool} />;
}

function PoolView({ pool }: { pool: Pool }) {
  const m0 = useTokenMeta(pool.denom0);
  const m1 = useTokenMeta(pool.denom1);
  const t0 = m0.token;
  const t1 = m1.token;
  const wallet = useWalletState();
  const position = usePoolPosition(pool, {
    decimals0: t0?.decimals ?? 0,
    decimals1: t1?.decimals ?? 0,
  });
  const [a, b] = orderedPair(pool.denom0, pool.denom1);

  return (
    <div className="swap-page swap-page--wide">
      <header className="swap-head">
        <Eyebrow>
          {BRAND.short} Swap · pool #{pool.id}
        </Eyebrow>
        <div className="swap-head__row">
          <h1 className="swap-head__title swap-pairhead">
            <PairLabel denom0={pool.denom0} denom1={pool.denom1} size="lg" live />
          </h1>
          <div className="flex flex-wrap gap-2">
            <RouteButton
              to="/"
              search={{ in: b, out: a }}
              size="sm"
              variant="primary"
              icon={<ArrowLeftRight size={14} aria-hidden />}
            >
              Swap
            </RouteButton>
            <ExternalButton
              href={links().scan.pool(pool.id)}
              size="sm"
              icon={<ExternalLink size={14} aria-hidden />}
            >
              Scan
            </ExternalButton>
          </div>
        </div>
        <div className="swap-pairhead">
          <Badge tone="olive">{formatBps(pool.feeBps, 2)} fee</Badge>
          {pool.source === 'graduation' && <Badge kind="GRADUATED" />}
        </div>
      </header>

      {pool.source === 'graduation' && (
        <p className="swap-warn swap-warn--info" data-testid="graduated-note">
          {GRADUATED_NOTE}
        </p>
      )}

      {/* phones: reserves, then the forms, then chart and trades; desktop: forms on the right */}
      <div className="swap-poolgrid">
        <div className="swap-poolgrid__stats">
          <PoolStats pool={pool} t0={t0} t1={t1} />
        </div>
        <div className="swap-poolgrid__chart grid min-w-0 gap-5">
          <PoolChart pool={pool} />
        </div>
        <div className="swap-poolgrid__side grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
          {wallet.account && t0 && t1 && (
            <PositionCard pool={pool} t0={t0} t1={t1} position={position} />
          )}
          {t0 && t1 ? (
            <LiquidityPanel pool={pool} token0={t0} token1={t1} myShares={position.shares} />
          ) : (
            <Skeleton height={320} />
          )}
        </div>
      </div>
    </div>
  );
}

function PoolStats({ pool, t0, t1 }: { pool: Pool; t0: SwapToken | null; t1: SwapToken | null }) {
  if (!t0 || !t1) return <Skeleton height={180} />;
  // Price of the non-native side in the native one (or side 0 in side 1 for token/token pools).
  const flip = isNative(pool.denom0);
  const [base, quote] = flip ? [t1, t0] : [t0, t1];
  const price = flip
    ? spotPrice0In1(pool.reserve1, t1.decimals, pool.reserve0, t0.decimals)
    : spotPrice0In1(pool.reserve0, t0.decimals, pool.reserve1, t1.decimals);
  return (
    <NotchedCard title="Reserves" data-testid="pool-stats">
      <dl className="dg-kv m-0">
        <div className="dg-kv__row">
          <dt>Price</dt>
          <dd data-testid="pool-price">
            <MonoValue>
              1 {displaySymbol(base)} = {formatPrice(price)} {displaySymbol(quote)}
            </MonoValue>
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Reserve {displaySymbol(t0)}</dt>
          <dd data-testid="reserve0">
            <Amount value={pool.reserve0} decimals={t0.decimals} symbol={displaySymbol(t0)} />
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Reserve {displaySymbol(t1)}</dt>
          <dd data-testid="reserve1">
            <Amount value={pool.reserve1} decimals={t1.decimals} symbol={displaySymbol(t1)} />
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>TVL</dt>
          <dd>
            <Compact value={pool.stats.tvlQuote} suffix={` ${DENOM.display}`} />
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Volume 24h</dt>
          <dd>
            <Compact value={pool.stats.volumeQuote24h} suffix={` ${DENOM.display}`} />
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Fees 24h</dt>
          <dd>
            <Compact value={pool.stats.feesQuote24h} suffix={` ${DENOM.display}`} />
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>APR (24h fees, annualized)</dt>
          <dd>
            {pool.stats.aprPct === null ? (
              <MonoValue tone="faint">—</MonoValue>
            ) : (
              <MonoValue>{formatPct(pool.stats.aprPct, 1)}</MonoValue>
            )}
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>LP supply</dt>
          <dd>
            <Amount value={pool.totalShares} decimals={6} symbol={`LP${pool.id}`} />
          </dd>
        </div>
      </dl>
    </NotchedCard>
  );
}

/** The pool's candles (token price in DEGEN) and its trades; DEGEN pools only (indexer, 02 §3). */
function PoolChart({ pool }: { pool: Pool }) {
  const { api } = useDegen();
  const [tf, setTf] = useState<Timeframe>('5m');
  const [mode, setMode] = useState<ChartMode>('price');
  const tokenDenom = isNative(pool.denom0)
    ? pool.denom1
    : isNative(pool.denom1)
      ? pool.denom0
      : null;
  const ta = tokenDenom ? taFromDenom(tokenDenom) : null;
  const { token } = useTokenMeta(tokenDenom);
  const candles = useQuery({
    queryKey: ['swap', 'poolCandles', pool.id, tf, pool.reserve0, pool.reserve1],
    queryFn: ({ signal }) => api.poolCandles(pool.id, tf, signal),
    enabled: !!ta,
    placeholderData: (prev) => prev,
    refetchInterval: POOL_CANDLES_REFRESH_MS,
  });
  const trades = useTrades(ta, { limit: 100 });
  const poolTrades = trades.trades.filter((t) => t.poolId === pool.id);

  if (!ta || !token) {
    return (
      <NotchedCard title="Chart">
        <EmptyState
          phrase="No chart for this pair."
          hint={`Charts and trades cover pools with a ${DENOM.display} side.`}
        />
      </NotchedCard>
    );
  }
  return (
    <>
      <CandleChart
        candles={candles.data ?? []}
        timeframe={tf}
        onTimeframe={setTf}
        mode={mode}
        onModeChange={setMode}
        supply={token.totalSupply}
        height={340}
        loading={candles.isLoading}
        error={candles.isError ? 'Chart data is unavailable.' : undefined}
        onRetry={() => void candles.refetch()}
        toolbarEnd={
          <Eyebrow>
            {displaySymbol(token)} in {DENOM.display}
          </Eyebrow>
        }
      />
      <NotchedCard title="Pool trades" flush>
        <TradeFeed
          trades={poolTrades}
          tokenDecimals={token.decimals}
          tokenSymbol={displaySymbol(token)}
          loading={trades.isLoading}
          error={trades.isError ? 'Trades are unavailable.' : null}
          onRetry={() => void trades.refetch()}
          onEndReached={trades.hasMore ? () => void trades.loadMore() : undefined}
          height={320}
        />
      </NotchedCard>
    </>
  );
}

function PositionCard({
  pool,
  t0,
  t1,
  position,
}: {
  pool: Pool;
  t0: SwapToken;
  t1: SwapToken;
  position: ReturnType<typeof usePoolPosition>;
}) {
  if (position.shares <= 0n) {
    return (
      <NotchedCard title="Your position">
        <p className="m-0 text-14 text-bone-dim" data-testid="no-position">
          No liquidity from this wallet yet. Deposit both sides to earn {formatBps(pool.feeBps, 2)}{' '}
          of every swap through this pool.
        </p>
      </NotchedCard>
    );
  }
  return (
    <NotchedCard title="Your position" data-testid="position">
      <dl className="dg-kv m-0">
        <div className="dg-kv__row">
          <dt>LP shares</dt>
          <dd data-testid="position-shares">
            <Amount value={position.shares} decimals={6} symbol={`LP${pool.id}`} />
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Pool share</dt>
          <dd>
            <MonoValue>{formatBps(position.shareBps, 2)}</MonoValue>
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Withdrawable</dt>
          <dd>
            <Amount value={position.amount0} decimals={t0.decimals} symbol={displaySymbol(t0)} />
            {' + '}
            <Amount value={position.amount1} decimals={t1.decimals} symbol={displaySymbol(t1)} />
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Value</dt>
          <dd>
            <Compact value={position.valueQuote} suffix={` ${DENOM.display}`} />
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Fees earned (est.)</dt>
          <dd data-testid="position-fees">
            {position.fees ? (
              <>
                <Amount
                  value={position.fees.fee0}
                  decimals={t0.decimals}
                  symbol={displaySymbol(t0)}
                />
                {' + '}
                <Amount
                  value={position.fees.fee1}
                  decimals={t1.decimals}
                  symbol={displaySymbol(t1)}
                />
                {position.feesPartial && <span className="text-bone-faint"> (partial)</span>}
              </>
            ) : (
              <MonoValue tone="faint">—</MonoValue>
            )}
          </dd>
        </div>
      </dl>
      <p className="m-0 mt-2 text-12 text-bone-faint">
        Fees are estimated from the growth of the pool invariant since your deposits; price moves
        are not counted.
      </p>
    </NotchedCard>
  );
}
