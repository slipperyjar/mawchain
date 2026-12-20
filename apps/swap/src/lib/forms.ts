/**
 * Button states of the pool forms (add, remove, create), pure so they are unit-tested like the
 * swap button: the first failing check wins and its label tells the user what to fix (03 §9).
 */
import { DENOM } from '@degen/config';
import { FEE_RESERVE } from './swap-state.ts';

export interface FormButton<K extends string> {
  kind: K;
  label: string;
  disabled: boolean;
}

const ready = <K extends string>(kind: K, label: string): FormButton<K> => ({
  kind,
  label,
  disabled: false,
});
const blocked = <K extends string>(kind: K, label: string): FormButton<K> => ({
  kind,
  label,
  disabled: true,
});

/** DEGEN this action spends besides gas (a native side of the deposit, the creation fee). */
function nativeShort(spendNative: bigint, balanceNative: bigint): boolean {
  return balanceNative < spendNative + FEE_RESERVE;
}

export interface Side {
  denom: string;
  symbol: string;
  amount: bigint | null;
  balance: bigint;
}

// ------------------------------------------------------------------------------------------- add

export type AddKind = 'connect' | 'enter' | 'no-balance' | 'no-fees' | 'too-small' | 'add';

export interface AddInput {
  connected: boolean;
  sides: [Side, Side];
  balanceNative: bigint;
  /** shares the deposit mints at the current reserves */
  shares: bigint;
}

export function addButtonState(i: AddInput): FormButton<AddKind> {
  if (!i.connected) return ready('connect', 'Connect wallet');
  const [a, b] = i.sides;
  if (!a.amount || !b.amount || a.amount <= 0n || b.amount <= 0n)
    return blocked('enter', 'Enter amount');
  for (const s of i.sides)
    if ((s.amount ?? 0n) > s.balance) return blocked('no-balance', `Not enough ${s.symbol}`);
  const spend = i.sides.reduce(
    (acc, s) => (s.denom === DENOM.base ? acc + (s.amount ?? 0n) : acc),
    0n,
  );
  if (nativeShort(spend, i.balanceNative))
    return blocked('no-fees', `Not enough ${DENOM.display} for fees`);
  if (i.shares <= 0n) return blocked('too-small', 'Amount too small');
  return ready('add', 'Add liquidity');
}

// ---------------------------------------------------------------------------------------- remove

export type RemoveKind = 'connect' | 'enter' | 'no-shares' | 'too-small' | 'no-fees' | 'remove';

export interface RemoveInput {
  connected: boolean;
  shares: bigint | null;
  balance: bigint;
  amount0: bigint;
  amount1: bigint;
  balanceNative: bigint;
}

export function removeButtonState(i: RemoveInput): FormButton<RemoveKind> {
  if (!i.connected) return ready('connect', 'Connect wallet');
  if (i.balance <= 0n) return blocked('no-shares', 'No liquidity in this pool');
  if (!i.shares || i.shares <= 0n) return blocked('enter', 'Enter amount');
  if (i.shares > i.balance) return blocked('no-shares', 'Not enough LP shares');
  if (i.amount0 <= 0n || i.amount1 <= 0n) return blocked('too-small', 'Amount too small');
  if (nativeShort(0n, i.balanceNative))
    return blocked('no-fees', `Not enough ${DENOM.display} for fees`);
  return ready('remove', 'Remove liquidity');
}

// ---------------------------------------------------------------------------------------- create

export type CreateKind =
  | 'connect'
  | 'select'
  | 'same'
  | 'lp-denom'
  | 'on-curve'
  | 'exists'
  | 'checking'
  | 'enter'
  | 'no-balance'
  | 'no-fees'
  | 'too-small'
  | 'create';

export interface CreateInput {
  connected: boolean;
  sides: [Side | null, Side | null];
  /** a side is a launchpad coin still on its curve (ErrDenomOnCurve) */
  onCurve: boolean;
  /** the pool for this pair and fee tier: its id, null when free, undefined while checking */
  existingPoolId: number | null | undefined;
  balanceNative: bigint;
  /** x/amm pool_creation_fee in udegen (0 when the params set none) */
  creationFee: bigint;
  /** isqrt(a*b) > MINIMUM_LIQUIDITY */
  enoughLiquidity: boolean;
}

export function createButtonState(i: CreateInput): FormButton<CreateKind> {
  if (!i.connected) return ready('connect', 'Connect wallet');
  const [a, b] = i.sides;
  if (!a || !b) return blocked('select', 'Select two tokens');
  if (a.denom === b.denom) return blocked('same', 'Pick two different tokens');
  if (a.denom.startsWith('amm/') || b.denom.startsWith('amm/'))
    return blocked('lp-denom', 'LP shares cannot be pooled');
  if (i.onCurve) return blocked('on-curve', 'Coin is still on its curve');
  if (i.existingPoolId === undefined) return blocked('checking', 'Checking pools…');
  if (i.existingPoolId !== null) return blocked('exists', `Pool #${i.existingPoolId} exists`);
  if (!a.amount || !b.amount || a.amount <= 0n || b.amount <= 0n)
    return blocked('enter', 'Enter amounts');
  for (const s of [a, b])
    if ((s.amount ?? 0n) > s.balance) return blocked('no-balance', `Not enough ${s.symbol}`);
  const spend =
    i.creationFee +
    [a, b].reduce((acc, s) => (s.denom === DENOM.base ? acc + (s.amount ?? 0n) : acc), 0n);
  if (nativeShort(spend, i.balanceNative))
    return blocked('no-fees', `Not enough ${DENOM.display} for the creation fee`);
  if (!i.enoughLiquidity) return blocked('too-small', 'Deposit too small');
  return ready('create', 'Create pool');
}
