import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DENOM } from '@degen/config';
import { TradePanel, type TradePanelProps, type TradeQuote } from '../src/components/TradePanel';

const token = { symbol: 'TRNCH', decimals: 6, denom: 't/x', status: 'curve' as const };

function quote(over: Partial<TradeQuote> = {}): TradeQuote {
  return {
    amountIn: '10000000',
    expectedOut: '2360000000000',
    minOut: '2336400000000',
    priceImpactBps: 20,
    fees: '100000',
    venue: 'curve',
    ...over,
  };
}

function setup(p: Partial<TradePanelProps> = {}) {
  const props: TradePanelProps = {
    token,
    connected: true,
    onConnect: vi.fn(),
    balances: { quote: '250000000', token: '5000000000000' },
    onQuote: vi.fn(async (req) => quote({ amountIn: req.amountIn })),
    onSubmit: vi.fn(async () => undefined),
    slippageBps: 100,
    onSlippageChange: vi.fn(),
    ...p,
  };
  const user = userEvent.setup();
  render(<TradePanel {...props} />);
  return { props, user, input: () => screen.getByLabelText(/You (pay|sell)/) };
}

describe('<TradePanel/> states (P07 §3)', () => {
  it('asks to connect when no wallet', async () => {
    const { props, user } = setup({ connected: false, balances: { quote: null, token: null } });
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(props.onConnect).toHaveBeenCalled();
  });

  it('starts at «Enter amount», then quotes and submits the intent', async () => {
    const { props, user, input } = setup();
    expect(screen.getByRole('button', { name: 'Enter amount' })).toBeDisabled();
    await user.type(input(), '10');
    const buy = await screen.findByRole('button', { name: 'Buy TRNCH' });
    expect(props.onQuote).toHaveBeenCalledWith(
      expect.objectContaining({ side: 'buy', amountIn: '10000000', slippageBps: 100 }),
    );
    expect(screen.getByText('2,360,000 TRNCH')).toBeInTheDocument();
    await user.click(buy);
    await waitFor(() =>
      expect(props.onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ side: 'buy', amountIn: '10000000', minOut: '2336400000000' }),
      ),
    );
  });

  it('blocks amounts above the balance', async () => {
    const { user, input } = setup();
    await user.type(input(), '1000');
    expect(screen.getByRole('button', { name: `Not enough ${DENOM.display}` })).toBeDisabled();
  });

  it('shows «Fetching quote…» while the quote is pending', async () => {
    const { user, input } = setup({ onQuote: () => new Promise(() => undefined) });
    await user.type(input(), '5');
    expect(await screen.findByRole('button', { name: /Fetching quote/ })).toBeDisabled();
  });

  it('offers a retry when quoting fails', async () => {
    const onQuote = vi
      .fn()
      .mockRejectedValueOnce(new Error('Quote service unreachable'))
      .mockResolvedValue(quote());
    const { user, input } = setup({ onQuote });
    await user.type(input(), '10');
    await user.click(await screen.findByRole('button', { name: 'Retry quote' }));
    expect(await screen.findByRole('button', { name: 'Buy TRNCH' })).toBeEnabled();
  });

  it('requires explicit consent above 5% price impact', async () => {
    const { user, input } = setup({
      onQuote: async (r) => quote({ amountIn: r.amountIn, priceImpactBps: 1240 }),
    });
    await user.type(input(), '200');
    expect(await screen.findByRole('button', { name: 'Confirm price impact' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /accept the price impact/i }));
    expect(screen.getByRole('button', { name: 'Buy TRNCH' })).toBeEnabled();
  });

  it('sell presets take a floor share of the token balance', async () => {
    const { user, input } = setup({ balances: { quote: '250000000', token: '3333333' } });
    await user.click(screen.getByRole('tab', { name: 'Sell' }));
    await user.click(screen.getByRole('button', { name: '50%' }));
    expect(input()).toHaveValue('1.666666');
  });

  it('graduated curve tokens point to Swap', () => {
    setup({ token: { ...token, status: 'graduated' }, curveOnly: true, swapHref: '/swap' });
    expect(screen.getByRole('link', { name: 'Trade on Swap' })).toHaveAttribute('href', '/swap');
  });

  it('shows the module pause reason', () => {
    setup({ disabledReason: 'Trading paused' });
    expect(screen.getByRole('button', { name: 'Trading paused' })).toBeDisabled();
  });
});

// keep act() import used for environments that need explicit flushing
void act;
