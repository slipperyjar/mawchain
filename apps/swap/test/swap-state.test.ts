import { describe, expect, it } from 'vitest';
import { DENOM } from '@degen/config';
import {
  FEE_RESERVE,
  fitAmount,
  swapButtonState,
  type SwapButtonInput,
} from '../src/lib/swap-state.ts';

const TOKEN = 't/maw1examplexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxpump';

const base: SwapButtonInput = {
  connected: true,
  connecting: false,
  denomIn: DENOM.base,
  denomOut: TOKEN,
  symbolIn: DENOM.display,
  side: 'exactIn',
  amount: 1_000_000n,
  balanceIn: 10_000_000n,
  balanceNative: 10_000_000n,
  quote: { phase: 'ready', amountIn: 1_000_000n, maxIn: 1_000_000n, priceImpactBps: 50 },
  impactConfirmed: false,
  stale: false,
  tx: 'idle',
};

const kind = (over: Partial<SwapButtonInput>) => swapButtonState({ ...base, ...over });

describe('swapButtonState', () => {
  it('is ready to swap with a fresh quote and enough balance', () => {
    expect(kind({})).toMatchObject({
      kind: 'swap',
      label: 'Swap',
      disabled: false,
      variant: 'primary',
    });
  });

  it('asks to connect first, even with a quote', () => {
    expect(kind({ connected: false })).toMatchObject({ kind: 'connect', disabled: false });
    expect(kind({ connected: false, connecting: true })).toMatchObject({
      kind: 'connecting',
      disabled: true,
    });
  });

  it('asks for a token and an amount', () => {
    expect(kind({ denomOut: null }).kind).toBe('select');
    expect(kind({ amount: null }).kind).toBe('enter');
    expect(kind({ amount: 0n }).kind).toBe('enter');
  });

  it('blocks a trade above the balance', () => {
    expect(kind({ balanceIn: 999_999n })).toMatchObject({
      kind: 'no-balance',
      label: `Not enough ${DENOM.display}`,
      disabled: true,
    });
  });

  it('checks exact-out against the quoted max in', () => {
    const quote = {
      phase: 'ready' as const,
      amountIn: 900n,
      maxIn: 2_000_000n,
      priceImpactBps: 10,
    };
    expect(kind({ side: 'exactOut', amount: 5n, quote, balanceIn: 1_999_999n }).kind).toBe(
      'no-balance',
    );
    expect(kind({ side: 'exactOut', amount: 5n, quote, balanceIn: 10_000_000n }).kind).toBe('swap');
  });

  it('waits for the quote', () => {
    expect(kind({ quote: { phase: 'loading' } }).kind).toBe('quoting');
    expect(kind({ quote: { phase: 'idle' } }).kind).toBe('quoting');
  });

  it('names a missing route and offers a retry for other errors', () => {
    const err = (code: 'NO_ROUTE' | 'INSUFFICIENT_LIQUIDITY' | 'ON_CURVE' | 'FAILED') =>
      kind({ quote: { phase: 'error', code, message: 'x' } });
    expect(err('NO_ROUTE')).toMatchObject({
      kind: 'no-route',
      label: 'No route for this pair',
      disabled: true,
    });
    expect(err('INSUFFICIENT_LIQUIDITY').label).toBe('Not enough liquidity');
    expect(err('ON_CURVE').label).toBe('Trade it against DEGEN');
    expect(err('FAILED')).toMatchObject({ kind: 'retry', disabled: false, variant: 'secondary' });
  });

  it('keeps the gas reserve when selling DEGEN', () => {
    const quote = {
      phase: 'ready' as const,
      amountIn: 1_000_000n,
      maxIn: 1_000_000n,
      priceImpactBps: 10,
    };
    expect(kind({ quote, balanceNative: 1_000_000n + FEE_RESERVE - 1n }).kind).toBe('no-fees');
    expect(kind({ quote, balanceNative: 1_000_000n + FEE_RESERVE }).kind).toBe('swap');
  });

  it('needs the reserve for a token-to-token trade too', () => {
    expect(
      kind({ denomIn: TOKEN, denomOut: `ibc/${'AB'.repeat(32)}`, balanceNative: FEE_RESERVE - 1n })
        .kind,
    ).toBe('no-fees');
  });

  it('requires a confirmation above 10% price impact', () => {
    const quote = { phase: 'ready' as const, amountIn: 1n, maxIn: 1n, priceImpactBps: 1001 };
    expect(kind({ quote, amount: 1n })).toMatchObject({ kind: 'confirm-impact', disabled: true });
    expect(kind({ quote, amount: 1n, impactConfirmed: true }).kind).toBe('swap');
    const atLimit = { ...quote, priceImpactBps: 1000 };
    expect(kind({ quote: atLimit, amount: 1n }).kind).toBe('swap');
  });

  it('turns into a review after the re-check found a stale price', () => {
    expect(kind({ stale: true })).toMatchObject({
      kind: 'review',
      label: 'Price updated — review',
      disabled: false,
      variant: 'secondary',
    });
  });

  it('shows the transaction phase while sending', () => {
    expect(kind({ tx: 'checking' })).toMatchObject({ kind: 'busy', label: 'Checking reserves…' });
    expect(kind({ tx: 'signing' }).label).toBe('Confirm in wallet…');
    expect(kind({ tx: 'pending', connected: false }).kind).toBe('busy');
  });
});

describe('fitAmount', () => {
  it('cuts extra fraction digits toward zero and leaves fitting input alone', () => {
    expect(fitAmount('0.1234567', 6)).toBe('0.123456');
    expect(fitAmount('12.99', 0)).toBe('12');
    expect(fitAmount('12.', 0)).toBe('12.');
    expect(fitAmount('1.5', 6)).toBe('1.5');
    expect(fitAmount('1.', 6)).toBe('1.');
    expect(fitAmount('', 6)).toBe('');
    expect(fitAmount('100', 0)).toBe('100');
  });
});
