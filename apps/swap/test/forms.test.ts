import { describe, expect, it } from 'vitest';
import { DENOM } from '@degen/config';
import {
  addButtonState,
  createButtonState,
  removeButtonState,
  type CreateInput,
} from '../src/lib/forms.ts';
import { FEE_RESERVE } from '../src/lib/swap-state.ts';

const tok = (amount: bigint | null, balance = 10_000_000n) => ({
  denom: 't/x',
  symbol: 'PEPE',
  amount,
  balance,
});
const native = (amount: bigint | null, balance = 10_000_000n) => ({
  denom: DENOM.base,
  symbol: DENOM.display,
  amount,
  balance,
});

describe('add liquidity button', () => {
  const base = {
    connected: true,
    sides: [tok(1_000_000n), native(1_000_000n)] as [
      ReturnType<typeof tok>,
      ReturnType<typeof native>,
    ],
    balanceNative: 10_000_000n,
    shares: 5n,
  };
  it('walks connect, amount, balance, fees, dust, ready', () => {
    expect(addButtonState({ ...base, connected: false }).kind).toBe('connect');
    expect(addButtonState({ ...base, sides: [tok(null), native(1n)] }).kind).toBe('enter');
    expect(addButtonState({ ...base, sides: [tok(2n, 1n), native(1n)] })).toMatchObject({
      kind: 'no-balance',
      label: 'Not enough PEPE',
    });
    expect(addButtonState({ ...base, balanceNative: 1_000_000n + FEE_RESERVE - 1n }).kind).toBe(
      'no-fees',
    );
    expect(addButtonState({ ...base, shares: 0n }).kind).toBe('too-small');
    expect(addButtonState(base)).toMatchObject({ kind: 'add', disabled: false });
  });
});

describe('remove liquidity button', () => {
  const base = {
    connected: true,
    shares: 10n,
    balance: 100n,
    amount0: 1n,
    amount1: 1n,
    balanceNative: FEE_RESERVE,
  };
  it('needs shares and a non-zero withdrawal', () => {
    expect(removeButtonState({ ...base, balance: 0n }).kind).toBe('no-shares');
    expect(removeButtonState({ ...base, shares: null }).kind).toBe('enter');
    expect(removeButtonState({ ...base, shares: 101n }).label).toBe('Not enough LP shares');
    expect(removeButtonState({ ...base, amount1: 0n }).kind).toBe('too-small');
    expect(removeButtonState({ ...base, balanceNative: FEE_RESERVE - 1n }).kind).toBe('no-fees');
    expect(removeButtonState(base).kind).toBe('remove');
  });
});

describe('create pool button', () => {
  const base: CreateInput = {
    connected: true,
    sides: [native(1_000_000n), tok(4_000_000n)],
    onCurve: false,
    existingPoolId: null,
    balanceNative: 100_000_000n,
    creationFee: 50_000_000n,
    enoughLiquidity: true,
  };
  it('refuses what the chain refuses', () => {
    expect(createButtonState({ ...base, sides: [native(1n), null] }).kind).toBe('select');
    expect(createButtonState({ ...base, sides: [native(1n), native(1n)] }).kind).toBe('same');
    expect(
      createButtonState({ ...base, sides: [native(1n), { ...tok(1n), denom: 'amm/1' }] }).kind,
    ).toBe('lp-denom');
    expect(createButtonState({ ...base, onCurve: true }).label).toBe('Coin is still on its curve');
    expect(createButtonState({ ...base, existingPoolId: undefined }).kind).toBe('checking');
    expect(createButtonState({ ...base, existingPoolId: 4 }).label).toBe('Pool #4 exists');
    expect(createButtonState({ ...base, enoughLiquidity: false }).kind).toBe('too-small');
  });
  it('reserves the creation fee and gas in DEGEN', () => {
    const need = 50_000_000n + 1_000_000n + FEE_RESERVE;
    expect(createButtonState({ ...base, balanceNative: need - 1n }).kind).toBe('no-fees');
    expect(createButtonState({ ...base, balanceNative: need })).toMatchObject({
      kind: 'create',
      label: 'Create pool',
    });
  });
});
