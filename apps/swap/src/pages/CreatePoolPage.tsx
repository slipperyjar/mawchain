/**
 * `/create` — a new constant-product pool (P10 §5): two tokens, the first deposit (which sets the
 * price), a fee tier from x/amm params and the creation fee. The form refuses what the chain would
 * refuse: a coin still on its curve (ErrDenomOnCurve), a pair and tier that already has a pool
 * (ErrPoolExists, checked against the chain), a deposit with isqrt(a*b) ≤ MINIMUM_LIQUIDITY.
 */
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useBalance, useDegen, useWalletState } from '@degen/react';
import { links, math, msgs } from '@degen/sdk';
import {
  Amount,
  Button,
  ErrorState,
  MonoValue,
  NotchedCard,
  SegmentedControl,
  Skeleton,
  formatBps,
  formatPrice,
  parseAmountInput,
} from '@degen/ui';
import { BRAND, DENOM } from '@degen/config';
import { RouteButton } from '../components/LinkButton.tsx';
import { PageHead } from '../components/PageHead.tsx';
import { SwapField } from '../components/SwapField.tsx';
import { TokenPicker } from '../components/TokenPicker.tsx';
import { useAmmParams } from '../hooks/chain.ts';
import { useTokenMeta } from '../hooks/useTokenMeta.ts';
import { useTxAction } from '../hooks/useTxAction.ts';
import { createButtonState } from '../lib/forms.ts';
import { createPreview } from '../lib/liquidity.ts';
import { ratioDec } from '../lib/price.ts';
import { FEE_RESERVE } from '../lib/swap-state.ts';
import { displaySymbol, isNative, type SwapToken } from '../lib/tokens.ts';
import { openConnect } from '../shell/connect.ts';

const PREFERRED_TIER = 30;

interface ChainPairPool {
  id: number;
  feeBps: number;
}

/** Pools of a pair on the chain, every fee tier (the indexer may lag a fresh pool). */
function usePairPools(a: string | null, b: string | null) {
  const { client } = useDegen();
  return useQuery({
    queryKey: ['swap', 'pairPools', a ?? '', b ?? ''],
    enabled: !!a && !!b && a !== b,
    staleTime: 10_000,
    queryFn: async (): Promise<ChainPairPool[]> => {
      const pools = await client.getPoolsByDenom(a as string);
      return pools
        .filter((p) => (p.denom0 === b || p.denom1 === b) && (p.denom0 === a || p.denom1 === a))
        .map((p) => ({ id: Number(p.id), feeBps: p.feeBps }))
        .sort((x, y) => x.feeBps - y.feeBps);
    },
  });
}

function pickTier(tiers: number[], chosen: number | null): number | null {
  if (chosen !== null && tiers.includes(chosen)) return chosen;
  if (tiers.includes(PREFERRED_TIER)) return PREFERRED_TIER;
  return tiers[0] ?? null;
}

export function CreatePoolPage() {
  const navigate = useNavigate();
  const wallet = useWalletState();
  const address = wallet.account?.address ?? null;
  const { client } = useDegen();
  const [denomA, setDenomA] = useState<string | null>(DENOM.base);
  const [denomB, setDenomB] = useState<string | null>(null);
  const [typedA, setTypedA] = useState('');
  const [typedB, setTypedB] = useState('');
  const [tierChoice, setTierChoice] = useState<number | null>(null);
  const [picker, setPicker] = useState<'a' | 'b' | null>(null);

  const metaA = useTokenMeta(denomA);
  const metaB = useTokenMeta(denomB);
  const tA = metaA.token;
  const tB = metaB.token;
  const balA = BigInt(useBalance(denomA ?? DENOM.base).balance ?? '0');
  const balB = BigInt(useBalance(denomB ?? DENOM.base).balance ?? '0');
  const balNative = BigInt(useBalance(DENOM.base).balance ?? '0');
  const ammParams = useAmmParams();
  const tiers = ammParams.params?.allowedFeeTiers ?? [];
  const tier = pickTier(tiers, tierChoice);
  const pairPools = usePairPools(denomA, denomB);
  const tx = useTxAction();

  const amountA = tA ? parseAmountInput(typedA, tA.decimals) : null;
  const amountB = tB ? parseAmountInput(typedB, tB.decimals) : null;
  const preview = amountA && amountB ? createPreview(amountA, amountB) : null;
  const fee = ammParams.params?.poolCreationFee ?? null;
  const creationFee = fee && fee.denom === DENOM.base ? BigInt(fee.amount) : 0n;
  const existing =
    !denomA || !denomB || denomA === denomB || tier === null
      ? null
      : pairPools.isSuccess
        ? (pairPools.data.find((p) => p.feeBps === tier)?.id ?? null)
        : undefined;
  const onCurve = [tA, tB].some((t) => t?.status === 'curve');
  const curveToken = [tA, tB].find((t) => t?.status === 'curve') ?? null;

  const button = createButtonState({
    connected: !!address,
    sides: [
      tA && denomA
        ? { denom: denomA, symbol: displaySymbol(tA), amount: amountA, balance: balA }
        : null,
      tB && denomB
        ? { denom: denomB, symbol: displaySymbol(tB), amount: amountB, balance: balB }
        : null,
    ],
    onCurve,
    existingPoolId: existing,
    balanceNative: balNative,
    creationFee,
    enoughLiquidity: !!preview,
  });

  const select = (side: 'a' | 'b', denom: string) => {
    if (side === 'a') {
      if (denom === denomB) setDenomB(denomA);
      setDenomA(denom);
    } else {
      if (denom === denomA) setDenomA(denomB);
      setDenomB(denom);
    }
    setPicker(null);
  };

  const submit = async () => {
    if (button.kind === 'connect') return openConnect();
    if (
      button.kind !== 'create' ||
      !address ||
      !denomA ||
      !denomB ||
      !amountA ||
      !amountB ||
      tier === null
    )
      return;
    const sorted = [denomA, denomB].sort();
    await tx.run(
      [
        msgs.amm.createPool({
          creator: address,
          denomA,
          amountA,
          denomB,
          amountB,
          feeBps: tier,
        }),
      ],
      {
        description: `Create ${displaySymbol(tA)} / ${displaySymbol(tB)} pool, ${formatBps(tier, 2)} fee`,
        onConfirmed: () => {
          void (async () => {
            const pools = await client.getPoolsByDenom(sorted[0] as string);
            const created = pools.find(
              (p) => p.denom0 === sorted[0] && p.denom1 === sorted[1] && p.feeBps === tier,
            );
            await pairPools.refetch();
            if (created)
              void navigate({ to: '/pool/$id', params: { id: String(Number(created.id)) } });
          })();
        },
      },
    );
  };

  const spendable = (denom: string | null, balance: bigint) =>
    denom && isNative(denom)
      ? balance > FEE_RESERVE + creationFee
        ? balance - FEE_RESERVE - creationFee
        : 0n
      : balance;

  return (
    <div className="swap-page swap-page--narrow">
      <PageHead
        eyebrow={`${BRAND.short} Swap · new pool`}
        title="Create a pool"
        lead="Pick two tokens and a fee tier. Your first deposit sets the starting price."
      />
      <NotchedCard title="New pool" strong className="swap-card" data-testid="create-card">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <TokenSide
            label="Token A"
            token={tA}
            loading={metaA.isLoading}
            typed={typedA}
            setTyped={setTypedA}
            balance={address ? balA : null}
            max={spendable(denomA, balA)}
            onPick={() => setPicker('a')}
            disabled={tx.busy}
            testId="create-a"
          />
          <div className="swap-flip" aria-hidden>
            <span className="swap-flip__plus">
              <Plus size={18} strokeWidth={1.75} />
            </span>
          </div>
          <TokenSide
            label="Token B"
            token={tB}
            loading={metaB.isLoading}
            typed={typedB}
            setTyped={setTypedB}
            balance={address ? balB : null}
            max={spendable(denomB, balB)}
            onPick={() => setPicker('b')}
            disabled={tx.busy}
            testId="create-b"
          />

          <div className="grid gap-2">
            <span className="dg-field__label">Fee tier</span>
            {ammParams.isLoading ? (
              <Skeleton height={36} />
            ) : ammParams.isError || tiers.length === 0 ? (
              <ErrorState
                compact
                title="Fee tiers unavailable"
                message="The chain did not answer. Pools cannot be created until it does."
                onRetry={() => void ammParams.refetch()}
                retrying={ammParams.isFetching}
              />
            ) : (
              <SegmentedControl
                label="Fee tier"
                value={tier === null ? '' : String(tier)}
                onChange={(v) => setTierChoice(Number(v))}
                options={tiers.map((t) => {
                  const taken = pairPools.data?.find((p) => p.feeBps === t);
                  return {
                    value: String(t),
                    label: taken ? `${formatBps(t, 2)} · #${taken.id}` : formatBps(t, 2),
                  };
                })}
              />
            )}
            <p className="m-0 text-12 text-bone-faint">
              Every swap pays this share of its input to the pool; part of it goes to the protocol.
            </p>
          </div>

          {curveToken && (
            <div
              className="swap-warn swap-warn--down grid gap-2"
              role="alert"
              data-testid="create-on-curve"
            >
              <span>
                {displaySymbol(curveToken)} is still on its bonding curve. Its pool opens when the
                curve sells out.
              </span>
              {curveToken.ta && (
                <a href={links().pump.token(curveToken.ta)}>Trade it on {BRAND.short} Pump</a>
              )}
            </div>
          )}

          {existing !== null && existing !== undefined && (
            <div className="swap-warn grid gap-2" role="status" data-testid="create-exists">
              <span>
                This pair already has a {tier !== null ? formatBps(tier, 2) : ''} pool. Add
                liquidity to it instead.
              </span>
              <RouteButton to="/pool/$id" params={{ id: String(existing) }} size="sm">
                Open pool #{existing}
              </RouteButton>
            </div>
          )}

          {tA && tB && amountA && amountB && amountA > 0n && amountB > 0n && (
            <dl className="dg-kv dg-trade__preview m-0" data-testid="create-preview">
              <div className="dg-kv__row">
                <dt>Initial price</dt>
                <dd data-testid="initial-price">
                  <MonoValue>
                    1 {displaySymbol(tA)} ={' '}
                    {formatPrice(ratioDec(amountB, tB.decimals, amountA, tA.decimals))}{' '}
                    {displaySymbol(tB)}
                  </MonoValue>
                </dd>
              </div>
              <div className="dg-kv__row">
                <dt>LP shares to you</dt>
                <dd>
                  {preview ? (
                    <Amount value={preview.shares} decimals={6} symbol="LP" />
                  ) : (
                    <MonoValue tone="down">Deposit too small</MonoValue>
                  )}
                </dd>
              </div>
              <div className="dg-kv__row">
                <dt>Locked forever</dt>
                <dd>
                  <Amount value={math.amm.MINIMUM_LIQUIDITY} decimals={6} symbol="LP" />
                </dd>
              </div>
            </dl>
          )}

          <dl className="dg-kv m-0">
            <div className="dg-kv__row">
              <dt>Creation fee</dt>
              <dd data-testid="creation-fee">
                {fee ? (
                  <Amount
                    value={fee.amount}
                    decimals={DENOM.exponent}
                    symbol={fee.denom === DENOM.base ? DENOM.display : fee.denom}
                  />
                ) : (
                  <MonoValue tone="faint">—</MonoValue>
                )}
              </dd>
            </div>
          </dl>

          <p className="swap-warn swap-warn--info" data-testid="first-provider-note">
            You are the first provider: your two amounts set the starting price. If it is off the
            market, arbitrage trades it back at your expense.{' '}
            {math.amm.MINIMUM_LIQUIDITY.toString()} base units of LP are burned so the pool can
            never be emptied.
          </p>

          <Button
            variant={
              button.kind === 'create' || button.kind === 'connect' ? 'primary' : 'secondary'
            }
            size="lg"
            block
            disabled={button.disabled || tx.busy}
            loading={tx.busy}
            onClick={() => void submit()}
            data-testid="create-cta"
            data-state={button.kind}
          >
            {tx.label ?? button.label}
          </Button>
        </div>
      </NotchedCard>

      <TokenPicker
        open={picker !== null}
        onClose={() => setPicker(null)}
        onSelect={(d) => picker && select(picker, d)}
        selected={picker === 'a' ? denomA : denomB}
        other={picker === 'a' ? denomB : denomA}
        title={picker === 'a' ? 'Token A' : 'Token B'}
      />
    </div>
  );
}

function TokenSide({
  label,
  token,
  loading,
  typed,
  setTyped,
  balance,
  max,
  onPick,
  disabled,
  testId,
}: {
  label: string;
  token: SwapToken | null;
  loading: boolean;
  typed: string;
  setTyped: (v: string) => void;
  balance: bigint | null;
  max: bigint;
  onPick: () => void;
  disabled: boolean;
  testId: string;
}) {
  return (
    <SwapField
      label={label}
      token={token}
      tokenLoading={loading}
      value={typed}
      editable={!!token}
      onChange={setTyped}
      onPickToken={onPick}
      balance={balance}
      max={max}
      onMax={setTyped}
      disabled={disabled}
      testId={testId}
    />
  );
}
