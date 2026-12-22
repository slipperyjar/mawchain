/**
 * `/positions` — the wallet's liquidity (P10 §4): every `amm/{id}` balance it holds, the pool
 * share, what it can withdraw now, the value in DEGEN and an estimate of the fees earned. LP
 * balances come from the chain, so a position shows even before the indexer has the pool stats.
 */
import { useMemo } from 'react';
import { Settings2 } from 'lucide-react';
import { useBalances, useName, usePool, useWalletState } from '@degen/react';
import { poolIdFromLpDenom, toEmojiAddress } from '@degen/sdk';
import {
  AddressLabel,
  Amount,
  Button,
  EmojiAddress,
  Compact,
  EmptyState,
  ErrorState,
  MonoValue,
  NotchedCard,
  Skeleton,
  formatBps,
} from '@degen/ui';
import { BRAND, DENOM } from '@degen/config';
import type { Address } from '@degen/types';
import { RouteButton } from '../components/LinkButton.tsx';
import { PageHead } from '../components/PageHead.tsx';
import { PairLabel } from '../components/PairLabel.tsx';
import { usePoolPosition } from '../hooks/usePoolPosition.ts';
import { useTokenMeta } from '../hooks/useTokenMeta.ts';
import { humanizeError } from '../lib/errors.ts';
import { displaySymbol } from '../lib/tokens.ts';
import { openConnect } from '../shell/connect.ts';

export function PositionsPage() {
  const wallet = useWalletState();
  const balances = useBalances();
  const lp = balances.balances
    .map((c) => ({ id: poolIdFromLpDenom(c.denom), amount: c.amount }))
    .filter((c): c is { id: number; amount: string } => c.id !== null && BigInt(c.amount) > 0n)
    .sort((a, b) => a.id - b.id);

  let body;
  if (!wallet.account) {
    body = (
      <EmptyState
        phrase="Connect to see your positions."
        hint="Pools you provide liquidity to show up here."
        action={
          <Button variant="primary" onClick={openConnect}>
            Connect wallet
          </Button>
        }
      />
    );
  } else if (balances.isLoading) {
    body = (
      <div className="grid gap-gap">
        <Skeleton height={140} />
        <Skeleton height={140} />
      </div>
    );
  } else if (balances.isError) {
    body = (
      <ErrorState
        message={humanizeError(balances.error).title}
        onRetry={() => void balances.refetch()}
        retrying={balances.isFetching}
      />
    );
  } else if (lp.length === 0) {
    body = (
      <EmptyState
        phrase="No positions yet."
        hint="Add liquidity to a pool and earn a share of every swap through it."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <RouteButton to="/pools" size="sm">
              Browse pools
            </RouteButton>
            <RouteButton to="/create" size="sm" variant="primary">
              Create pool
            </RouteButton>
          </div>
        }
      />
    );
  } else {
    body = (
      <div className="grid gap-gap md:grid-cols-2" data-testid="positions">
        {lp.map((p) => (
          <PositionRow key={p.id} poolId={p.id} />
        ))}
      </div>
    );
  }

  return (
    <div className="swap-page swap-page--mid">
      <PageHead
        eyebrow={`${BRAND.short} Swap · liquidity`}
        title="Your positions"
        lead="Every pool share this wallet holds, what it can withdraw and the fees it earned."
      >
        {wallet.account && <Owner address={wallet.account.address} />}
      </PageHead>
      {lp.length > 0 && wallet.account && !balances.isLoading && !balances.isError ? (
        body
      ) : (
        <NotchedCard>{body}</NotchedCard>
      )}
    </div>
  );
}

/** The wallet the page is about: name or `maw1…`, and its emoji spelling (02 §8.1). */
function Owner({ address }: { address: Address }) {
  const { name } = useName(address);
  const emoji = useMemo(() => {
    try {
      return toEmojiAddress(address);
    } catch {
      return null;
    }
  }, [address]);
  return (
    <div className="swap-owner" data-testid="owner">
      <AddressLabel address={address} name={name} />
      {emoji && <EmojiAddress emoji={emoji} display="short" />}
    </div>
  );
}

function PositionRow({ poolId }: { poolId: number }) {
  const { pool, isError } = usePool(poolId);
  const t0 = useTokenMeta(pool?.denom0, { live: false }).token;
  const t1 = useTokenMeta(pool?.denom1, { live: false }).token;
  const position = usePoolPosition(pool, {
    decimals0: t0?.decimals ?? 0,
    decimals1: t1?.decimals ?? 0,
  });

  if (isError) {
    return (
      <NotchedCard title={`Pool #${poolId}`}>
        <ErrorState compact message="The indexer has no data for this pool yet." />
      </NotchedCard>
    );
  }
  if (!pool || !t0 || !t1) return <Skeleton height={180} />;
  return (
    <NotchedCard
      title={<PairLabel denom0={pool.denom0} denom1={pool.denom1} />}
      actions={
        <span className="font-mono text-12 text-bone-dim">
          #{pool.id} · {formatBps(pool.feeBps, 2)}
        </span>
      }
      data-testid={`position-${pool.id}`}
    >
      <dl className="dg-kv m-0">
        <div className="dg-kv__row">
          <dt>LP shares</dt>
          <dd>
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
          <dd>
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
              </>
            ) : (
              <MonoValue tone="faint">—</MonoValue>
            )}
          </dd>
        </div>
      </dl>
      <div className="mt-3 flex justify-end">
        <RouteButton
          to="/pool/$id"
          params={{ id: String(pool.id) }}
          size="sm"
          icon={<Settings2 size={14} aria-hidden />}
        >
          Manage
        </RouteButton>
      </div>
    </NotchedCard>
  );
}
