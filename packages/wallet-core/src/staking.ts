/**
 * Staking reads for the Stake screen (P08 §2.6): the delegator's delegations, pending rewards and
 * unbondings from the chain REST gateway through `DegenClient.rest`; the validator list with uptime
 * comes from the Indexer API (`/v1/validators`).
 */
import type { DegenClient } from '@degen/sdk/client';

export interface Delegation {
  validator: string;
  /** base units of the bond denom */
  amount: string;
}

export interface Unbonding {
  validator: string;
  amount: string;
  completesAt: number;
}

export interface StakingPosition {
  delegations: Delegation[];
  /** Pending rewards per validator, integer base units (rounded down from the chain's decimals). */
  rewards: Array<{ validator: string; amount: string }>;
  totalRewards: string;
  unbondings: Unbonding[];
}

/** "123.456789012345678900" → "123" (rewards are DecCoins; the chain pays out the integer part). */
export function decFloor(dec: string): string {
  const m = /^(\d+)(?:\.\d+)?$/.exec(dec.trim());
  return m ? (m[1] as string).replace(/^0+(?=\d)/, '') : '0';
}

export async function stakingPosition(
  client: DegenClient,
  delegator: string,
  bondDenom: string,
): Promise<StakingPosition> {
  const [dels, rewards, unbonds] = await Promise.all([
    client.rest<{
      delegation_responses?: Array<{
        delegation: { validator_address: string };
        balance: { amount: string };
      }>;
    }>(`/cosmos/staking/v1beta1/delegations/${delegator}`, { 'pagination.limit': 200 }),
    client.rest<{
      rewards?: Array<{
        validator_address: string;
        reward: Array<{ denom: string; amount: string }>;
      }>;
    }>(`/cosmos/distribution/v1beta1/delegators/${delegator}/rewards`),
    client.rest<{
      unbonding_responses?: Array<{
        validator_address: string;
        entries: Array<{ balance: string; completion_time: string }>;
      }>;
    }>(`/cosmos/staking/v1beta1/delegators/${delegator}/unbonding_delegations`, {
      'pagination.limit': 200,
    }),
  ]);
  const delegations = (dels.delegation_responses ?? [])
    .map((d) => ({ validator: d.delegation.validator_address, amount: d.balance.amount }))
    .filter((d) => BigInt(d.amount) > 0n);
  const rewardList = (rewards.rewards ?? []).map((r) => ({
    validator: r.validator_address,
    amount: decFloor(r.reward.find((c) => c.denom === bondDenom)?.amount ?? '0'),
  }));
  const totalRewards = rewardList.reduce((s, r) => s + BigInt(r.amount), 0n).toString();
  const unbondings = (unbonds.unbonding_responses ?? []).flatMap((u) =>
    u.entries.map((e) => ({
      validator: u.validator_address,
      amount: e.balance,
      completesAt: Date.parse(e.completion_time),
    })),
  );
  return { delegations, rewards: rewardList, totalRewards, unbondings };
}
