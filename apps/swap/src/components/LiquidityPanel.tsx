/**
 * Add / remove liquidity for one pool (P10 §4). Amounts follow the pool price: typing one side
 * fills the other at the current reserves (rounded up, so the typed side binds), the preview is
 * the chain's own share math (`math.amm`, bit-exact) and `min_shares` / `min_a` / `min_b` carry
 * the slippage from the swap settings. The other side re-derives live as the reserves move.
 */
import { useState } from 'react';
import { msgs } from '@degen/sdk';
import { useBalance, useWalletState } from '@degen/react';
import type { Pool } from '@degen/types';
import {
  Amount,
  AmountInput,
  Button,
  MonoValue,
  NotchedCard,
  Tabs,
  amountToInput,
  formatBps,
  parseAmountInput,
} from '@degen/ui';
import { DENOM } from '@degen/config';
import { useTokenMeta } from '../hooks/useTokenMeta.ts';
import { useTxAction } from '../hooks/useTxAction.ts';
import { addButtonState, removeButtonState } from '../lib/forms.ts';
import {
  addPreview,
  pairedAmount,
  removePreview,
  sharesForPercent,
  type Side,
} from '../lib/liquidity.ts';
import { marketDivergenceBps } from '../lib/price.ts';
import { useSwapSettings } from '../lib/settings.ts';
import { FEE_RESERVE } from '../lib/swap-state.ts';
import { displaySymbol, isNative, type SwapToken } from '../lib/tokens.ts';
import { openConnect } from '../shell/connect.ts';
import { SwapSettings } from './SwapSettings.tsx';

type Mode = 'add' | 'remove';

export interface LiquidityPanelProps {
  pool: Pool;
  token0: SwapToken;
  token1: SwapToken;
  myShares: bigint;
}

const big = (v: string | null | undefined) => BigInt(v ?? '0');

/** Above this gap between the pool price and the market price the add form warns. */
export const DIVERGENCE_WARN_BPS = 300;

/** Most of a balance a deposit may use: the native side keeps the gas reserve. */
function spendable(denom: string, balance: bigint): bigint {
  if (!isNative(denom)) return balance;
  return balance > FEE_RESERVE ? balance - FEE_RESERVE : 0n;
}

export function LiquidityPanel({ pool, token0, token1, myShares }: LiquidityPanelProps) {
  const [mode, setMode] = useState<Mode>('add');
  return (
    <NotchedCard title="Liquidity" actions={<SwapSettings showMode={false} />} strong>
      {/* one shrinkable column: an implicit `auto` track let the inputs push past the card */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-gap" data-testid="liquidity-panel">
        <Tabs<Mode>
          label="Liquidity action"
          variant="boxed"
          fill
          value={mode}
          onChange={setMode}
          items={[
            { id: 'add', label: 'Add' },
            { id: 'remove', label: 'Remove' },
          ]}
        />
        {mode === 'add' ? (
          <AddForm pool={pool} token0={token0} token1={token1} myShares={myShares} />
        ) : (
          <RemoveForm pool={pool} token0={token0} token1={token1} myShares={myShares} />
        )}
      </div>
    </NotchedCard>
  );
}

// ------------------------------------------------------------------------------------------- add

function AddForm({ pool, token0, token1, myShares }: LiquidityPanelProps) {
  const wallet = useWalletState();
  const address = wallet.account?.address ?? null;
  const slippageBps = useSwapSettings((s) => s.slippageBps);
  const [typed, setTyped] = useState<{ side: Side; value: string }>({ side: 0, value: '' });
  const stats0 = useTokenMeta(pool.denom0).stats;
  const stats1 = useTokenMeta(pool.denom1).stats;
  const divergence = marketDivergenceBps(
    pool,
    token0.decimals,
    token1.decimals,
    isNative(pool.denom0) ? '1' : (stats0?.priceQuote ?? null),
    isNative(pool.denom1) ? '1' : (stats1?.priceQuote ?? null),
  );
  const empty = big(pool.reserve0) === 0n || big(pool.reserve1) === 0n;
  const bal0 = big(useBalance(pool.denom0).balance);
  const bal1 = big(useBalance(pool.denom1).balance);
  const balNative = big(useBalance(DENOM.base).balance);
  const tx = useTxAction();

  const tokens = [token0, token1] as const;
  const typedAmount = parseAmountInput(typed.value, tokens[typed.side].decimals);
  const otherSide: Side = typed.side === 0 ? 1 : 0;
  const otherAmount = typedAmount ? pairedAmount(pool, typed.side, typedAmount) : null;
  const amounts: [bigint | null, bigint | null] =
    typed.side === 0 ? [typedAmount, otherAmount] : [otherAmount, typedAmount];
  const preview =
    !empty && amounts[0] && amounts[1] && amounts[0] > 0n && amounts[1] > 0n
      ? addPreview(pool, amounts[0], amounts[1], slippageBps, myShares)
      : null;

  const button = addButtonState({
    connected: !!address,
    sides: [
      { denom: pool.denom0, symbol: displaySymbol(token0), amount: amounts[0], balance: bal0 },
      { denom: pool.denom1, symbol: displaySymbol(token1), amount: amounts[1], balance: bal1 },
    ],
    balanceNative: balNative,
    shares: preview?.shares ?? 0n,
  });

  const display = (side: Side): string => {
    if (side === typed.side) return typed.value;
    const v = side === otherSide ? otherAmount : null;
    return v ? amountToInput(v, tokens[side].decimals) : '';
  };

  const submit = async () => {
    if (button.kind === 'connect') return openConnect();
    if (button.kind !== 'add' || !address || !preview) return;
    await tx.run(
      [
        msgs.amm.addLiquidity({
          sender: address,
          poolId: BigInt(pool.id),
          maxA: amounts[0] as bigint,
          maxB: amounts[1] as bigint,
          minShares: preview.minShares,
        }),
      ],
      {
        description: `Add ${amountToInput(preview.amount0, token0.decimals)} ${displaySymbol(token0)} + ${amountToInput(preview.amount1, token1.decimals)} ${displaySymbol(token1)} to pool #${pool.id}`,
        onConfirmed: () => setTyped({ side: typed.side, value: '' }),
      },
    );
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-gap" data-testid="add-form">
      {empty && (
        <p className="swap-warn swap-warn--down" role="alert">
          This pool has no reserves, so there is no price to deposit at.
        </p>
      )}
      {divergence !== null && divergence > DIVERGENCE_WARN_BPS && (
        <p className="swap-warn" role="status" data-testid="price-divergence">
          The pool price is {formatBps(divergence, 1)} off the market price. Your deposit is valued
          at the pool price, and arbitrage will move it toward the market.
        </p>
      )}
      {([0, 1] as const).map((side) => (
        <AmountInput
          key={side}
          label={side === 0 ? 'Deposit' : 'And'}
          value={display(side)}
          onChange={(v) => setTyped({ side, value: v })}
          decimals={tokens[side].decimals}
          symbol={displaySymbol(tokens[side])}
          balance={address ? (side === 0 ? bal0 : bal1).toString() : null}
          max={spendable(
            side === 0 ? pool.denom0 : pool.denom1,
            side === 0 ? bal0 : bal1,
          ).toString()}
          disabled={tx.busy}
        />
      ))}
      {preview && (
        <dl
          className="dg-kv dg-trade__preview m-0"
          data-testid="add-preview"
          data-shares={preview.shares.toString()}
          data-amount0={preview.amount0.toString()}
          data-amount1={preview.amount1.toString()}
        >
          <div className="dg-kv__row">
            <dt>Deposit</dt>
            <dd>
              <Amount
                value={preview.amount0}
                decimals={token0.decimals}
                symbol={displaySymbol(token0)}
              />
              {' + '}
              <Amount
                value={preview.amount1}
                decimals={token1.decimals}
                symbol={displaySymbol(token1)}
              />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>LP shares</dt>
            <dd>
              <Amount value={preview.shares} decimals={6} symbol={`LP${pool.id}`} />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>Min shares ({formatBps(slippageBps, 2)} slippage)</dt>
            <dd data-testid="min-shares">
              <Amount value={preview.minShares} decimals={6} symbol={null} />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>Your pool share after</dt>
            <dd>
              <MonoValue>{formatBps(preview.shareAfterBps, 2)}</MonoValue>
            </dd>
          </div>
        </dl>
      )}
      <Button
        variant={button.kind === 'add' || button.kind === 'connect' ? 'primary' : 'secondary'}
        size="lg"
        block
        disabled={button.disabled || tx.busy}
        loading={tx.busy}
        onClick={() => void submit()}
        data-testid="add-cta"
        data-state={button.kind}
      >
        {tx.label ?? button.label}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- remove

const PERCENTS = [25, 50, 75, 100] as const;

function RemoveForm({ pool, token0, token1, myShares }: LiquidityPanelProps) {
  const wallet = useWalletState();
  const address = wallet.account?.address ?? null;
  const slippageBps = useSwapSettings((s) => s.slippageBps);
  const balNative = big(useBalance(DENOM.base).balance);
  const [value, setValue] = useState('');
  const tx = useTxAction();
  const lpSymbol = `LP${pool.id}`;

  const shares = parseAmountInput(value, 6);
  const preview =
    shares && shares > 0n && shares <= big(pool.totalShares)
      ? removePreview(pool, shares, slippageBps)
      : null;
  const button = removeButtonState({
    connected: !!address,
    shares,
    balance: myShares,
    amount0: preview?.amount0 ?? 0n,
    amount1: preview?.amount1 ?? 0n,
    balanceNative: balNative,
  });

  const submit = async () => {
    if (button.kind === 'connect') return openConnect();
    if (button.kind !== 'remove' || !address || !preview) return;
    await tx.run(
      [
        msgs.amm.removeLiquidity({
          sender: address,
          poolId: BigInt(pool.id),
          shares: preview.shares,
          minA: preview.min0,
          minB: preview.min1,
        }),
      ],
      {
        description: `Remove ${amountToInput(preview.shares, 6)} ${lpSymbol} from pool #${pool.id}`,
        onConfirmed: () => setValue(''),
      },
    );
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-gap" data-testid="remove-form">
      <AmountInput
        label="Burn LP shares"
        value={value}
        onChange={setValue}
        decimals={6}
        symbol={lpSymbol}
        balance={address ? myShares.toString() : null}
        disabled={tx.busy}
      />
      <div className="grid grid-cols-4 gap-2" role="group" aria-label="Share of your position">
        {PERCENTS.map((pct) => (
          <Button
            key={pct}
            size="sm"
            variant="secondary"
            disabled={myShares <= 0n || tx.busy}
            onClick={() => setValue(amountToInput(sharesForPercent(myShares, pct), 6))}
          >
            {pct === 100 ? 'MAX' : `${pct}%`}
          </Button>
        ))}
      </div>
      {preview && (
        <dl
          className="dg-kv dg-trade__preview m-0"
          data-testid="remove-preview"
          data-shares={preview.shares.toString()}
          data-amount0={preview.amount0.toString()}
          data-amount1={preview.amount1.toString()}
        >
          <div className="dg-kv__row">
            <dt>You receive</dt>
            <dd>
              <Amount
                value={preview.amount0}
                decimals={token0.decimals}
                symbol={displaySymbol(token0)}
              />
              {' + '}
              <Amount
                value={preview.amount1}
                decimals={token1.decimals}
                symbol={displaySymbol(token1)}
              />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>At least ({formatBps(slippageBps, 2)} slippage)</dt>
            <dd>
              <Amount
                value={preview.min0}
                decimals={token0.decimals}
                symbol={displaySymbol(token0)}
              />
              {' + '}
              <Amount
                value={preview.min1}
                decimals={token1.decimals}
                symbol={displaySymbol(token1)}
              />
            </dd>
          </div>
        </dl>
      )}
      <Button
        variant={button.kind === 'remove' || button.kind === 'connect' ? 'primary' : 'secondary'}
        size="lg"
        block
        disabled={button.disabled || tx.busy}
        loading={tx.busy}
        onClick={() => void submit()}
        data-testid="remove-cta"
        data-state={button.kind}
      >
        {tx.label ?? button.label}
      </Button>
    </div>
  );
}
