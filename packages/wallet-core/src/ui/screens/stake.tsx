/**
 * Stake (P08 §2.6): validators from `/v1/validators` (uptime, commission), the user's delegations
 * and rewards from the chain, delegate / undelegate / redelegate / claim rewards.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DENOM } from '@degen/config';
import { useBalance, useDegen } from '@degen/react';
import { msgs } from '@degen/sdk';
import type { ValidatorInfo } from '@degen/types';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  NotchedCard,
  SegmentedControl,
  Select,
  SkeletonText,
  amountToInput,
  cleanText,
  formatBps,
  parseAmountInput,
  sanitizeAmountTyping,
} from '@degen/ui';
import { stakingPosition } from '../../staking.ts';
import { ScreenHeader } from '../components.tsx';
import { useAccount } from '../context.tsx';
import { FlowSteps, useTxFlow } from '../flow.tsx';
import { Num, formatDec, useNumberStyle } from '../format.tsx';
import { MAX_SEND_FEE_RESERVE } from './send.tsx';

type Action = 'delegate' | 'undelegate' | 'redelegate';

export function Stake() {
  const account = useAccount();
  const { api, client } = useDegen();
  const flow = useTxFlow();
  const style = useNumberStyle();
  const address = account?.address ?? null;
  const [selected, setSelected] = useState<string | null>(null);
  const [action, setAction] = useState<Action>('delegate');
  const [amount, setAmount] = useState('');
  const [dest, setDest] = useState('');
  const validators = useQuery({
    queryKey: ['wallet', 'validators'],
    queryFn: ({ signal }) => api.validators(signal),
    staleTime: 60_000,
  });
  const position = useQuery({
    queryKey: ['wallet', 'staking', address],
    queryFn: () => stakingPosition(client, address as string, DENOM.base),
    enabled: !!address,
    staleTime: 10_000,
  });
  const { balance } = useBalance(DENOM.base, address);

  const delegated = useMemo(
    () => new Map((position.data?.delegations ?? []).map((d) => [d.validator, BigInt(d.amount)])),
    [position.data],
  );
  const rewards = useMemo(
    () => new Map((position.data?.rewards ?? []).map((r) => [r.validator, BigInt(r.amount)])),
    [position.data],
  );
  const totalStaked = [...delegated.values()].reduce((a, b) => a + b, 0n);
  const totalUnbonding = (position.data?.unbondings ?? []).reduce(
    (a, u) => a + BigInt(u.amount),
    0n,
  );
  const totalRewards = BigInt(position.data?.totalRewards ?? '0');
  const sorted = useMemo(
    () =>
      [...(validators.data ?? [])]
        .filter((v) => v.status === 'bonded' || delegated.has(v.operator))
        .sort((a, b) => (BigInt(b.votingPower) > BigInt(a.votingPower) ? 1 : -1)),
    [validators.data, delegated],
  );

  if (!account) return null;
  const current = sorted.find((v) => v.operator === selected) ?? null;
  const free =
    BigInt(balance ?? '0') > MAX_SEND_FEE_RESERVE
      ? BigInt(balance ?? '0') - MAX_SEND_FEE_RESERVE
      : 0n;
  const max = action === 'delegate' ? free : selected ? (delegated.get(selected) ?? 0n) : 0n;
  const parsed = parseAmountInput(amount, DENOM.exponent);
  const amountError = parsed !== null && parsed > max ? 'More than available' : null;
  const ready =
    !!current &&
    parsed !== null &&
    parsed > 0n &&
    !amountError &&
    (action !== 'redelegate' || (!!dest && dest !== selected));

  const submit = () => {
    if (!current || parsed === null) return;
    const coin = { denom: DENOM.base, amount: parsed.toString() };
    const m =
      action === 'delegate'
        ? msgs.staking.delegate({
            delegator: account.address,
            validator: current.operator,
            amount: coin,
          })
        : action === 'undelegate'
          ? msgs.staking.undelegate({
              delegator: account.address,
              validator: current.operator,
              amount: coin,
            })
          : msgs.staking.redelegate({
              delegator: account.address,
              from: current.operator,
              to: dest,
              amount: coin,
            });
    void flow.prepare([m]);
  };

  const claimAll = () => {
    const withRewards = [...rewards.entries()].filter(([, v]) => v > 0n).map(([op]) => op);
    if (withRewards.length === 0) return;
    void flow.prepare(
      withRewards.map((validator) =>
        msgs.distribution.withdrawRewards({ delegator: account.address, validator }),
      ),
    );
  };

  return (
    <div className="wl-stack" data-testid="stake">
      <ScreenHeader mark="Earn with validators" title="Stake" />
      <FlowSteps
        flow={flow}
        confirmLabel="Sign"
        onDone={() => {
          setAmount('');
          void position.refetch();
        }}
      >
        <NotchedCard strong>
          <dl className="dg-kv">
            <div className="dg-kv__row">
              <dt>Staked</dt>
              <dd>
                <Num value={totalStaked} decimals={DENOM.exponent} />
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Rewards</dt>
              <dd>
                <Num value={totalRewards} decimals={DENOM.exponent} />
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Unbonding</dt>
              <dd>
                <Num value={totalUnbonding} decimals={DENOM.exponent} />
              </dd>
            </div>
          </dl>
          <Button
            variant="primary"
            block
            disabled={totalRewards === 0n}
            loading={flow.state.step === 'preparing'}
            onClick={claimAll}
          >
            Claim rewards
          </Button>
        </NotchedCard>

        {current && (
          <NotchedCard title={cleanText(current.moniker) || 'Validator'} strong>
            <form
              className="wl-stack"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <SegmentedControl<Action>
                label="Action"
                value={action}
                onChange={(a) => {
                  setAction(a);
                  setAmount('');
                }}
                size="sm"
                options={[
                  { value: 'delegate', label: 'Delegate' },
                  {
                    value: 'undelegate',
                    label: 'Undelegate',
                    disabled: !delegated.get(current.operator),
                  },
                  {
                    value: 'redelegate',
                    label: 'Redelegate',
                    disabled: !delegated.get(current.operator),
                  },
                ]}
              />
              {action === 'redelegate' && (
                <Select
                  label="Move to"
                  value={dest}
                  onChange={(e) => setDest(e.target.value)}
                  placeholder="Pick a validator"
                  options={sorted
                    .filter((v) => v.operator !== current.operator && !v.jailed)
                    .map((v) => ({ value: v.operator, label: cleanText(v.moniker) || v.operator }))}
                />
              )}
              <Input
                label="Amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(sanitizeAmountTyping(e.target.value, DENOM.exponent))}
                placeholder="0"
                mono
                error={amountError ?? undefined}
                aside={
                  <span className="wl-muted">
                    Available <Num value={max} decimals={DENOM.exponent} />
                  </span>
                }
                suffix={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={max === 0n}
                    onClick={() => setAmount(amountToInput(max, DENOM.exponent))}
                  >
                    MAX
                  </Button>
                }
              />
              {action === 'undelegate' && (
                <p className="wl-muted">
                  Undelegated DEGEN stays locked for the unbonding period of the network.
                </p>
              )}
              <div className="wl-actions">
                <Button type="button" variant="ghost" onClick={() => setSelected(null)}>
                  Close
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!ready}
                  loading={flow.state.step === 'preparing'}
                >
                  Review
                </Button>
              </div>
            </form>
          </NotchedCard>
        )}

        <section className="wl-stack wl-stack--tight">
          <h2 className="wl-subhead">Validators</h2>
          {validators.isLoading && <SkeletonText lines={4} />}
          {validators.isError && (
            <ErrorState
              compact
              message="The validator list is unavailable."
              onRetry={() => void validators.refetch()}
            />
          )}
          {!validators.isLoading && !validators.isError && sorted.length === 0 && (
            <EmptyState compact seed="validators" />
          )}
          <ul className="wl-list">
            {sorted.map((v) => (
              <ValidatorRow
                key={v.operator}
                v={v}
                mine={delegated.get(v.operator) ?? 0n}
                uptime={formatDec(v.uptimePct, style, 1)}
                active={v.operator === selected}
                onSelect={() => {
                  setSelected(v.operator);
                  setAction('delegate');
                  setAmount('');
                }}
              />
            ))}
          </ul>
        </section>
      </FlowSteps>
    </div>
  );
}

function ValidatorRow({
  v,
  mine,
  uptime,
  active,
  onSelect,
}: {
  v: ValidatorInfo;
  mine: bigint;
  uptime: string;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="wl-row wl-row--button"
        aria-pressed={active}
        onClick={onSelect}
        disabled={v.jailed && mine === 0n}
      >
        <div className="wl-row__main">
          <span className="wl-row__title">
            {cleanText(v.moniker) || 'Unnamed'}
            {v.jailed && (
              <Badge tone="down" className="wl-ml">
                JAILED
              </Badge>
            )}
          </span>
          <span className="wl-row__sub dg-mono">
            uptime {uptime}% · commission {formatBps(v.commissionBps, 1)}
          </span>
        </div>
        <div className="wl-row__end">
          {mine > 0n ? (
            <Num value={mine} decimals={DENOM.exponent} />
          ) : (
            <span className="wl-muted">Delegate</span>
          )}
        </div>
      </button>
    </li>
  );
}
