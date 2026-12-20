import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Trade } from '@degen/types';
import { RiskPanel } from '../src/components/token';
import { TradeFeed } from '../src/components/TradeFeed';

const risk = {
  creatorPct: '20',
  top10Pct: '12',
  snipers: 2,
  snipersPct: '1.5',
  bundlePct: null,
  insidersPct: '0',
  creatorSold: false,
};

const trade = (id: string, trader: string, side: Trade['side']): Trade => ({
  id,
  height: 10,
  txHash: `HASH${id}`,
  ts: Date.now(),
  ta: 'maw1ta',
  venue: 'curve',
  poolId: null,
  side,
  trader,
  traderName: null,
  tokenAmount: '1000000',
  quoteAmount: '2000000',
  priceQuote: '0.002',
  mcapQuote: '2000',
  app: null,
  tags: [],
});

describe('<RiskPanel hints/>', () => {
  it('adds a help button with a tooltip only to rows that have a hint', async () => {
    const user = userEvent.setup();
    render(<RiskPanel risk={risk} hints={{ creatorPct: 'Share held by the creator address' }} />);
    const help = screen.getByRole('button', { name: 'About Creator holds' });
    expect(screen.queryByRole('button', { name: 'About Top 10 holders' })).toBeNull();
    await user.hover(help);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Share held by the creator');
  });

  it('renders without hints exactly as before (no buttons)', () => {
    render(<RiskPanel risk={risk} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText('[ 1 FLAG ]')).toBeInTheDocument();
  });
});

describe('<TradeFeed onTraderClick/>', () => {
  it('turns makers into toggle buttons without a nested Scan link', async () => {
    const user = userEvent.setup();
    const onTrader = vi.fn();
    const A = 'maw1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqa';
    render(
      <TradeFeed
        trades={[trade('1', A, 'buy')]}
        tokenDecimals={6}
        tokenSymbol="MUD"
        onTraderClick={onTrader}
        activeTrader={A}
      />,
    );
    const btn = screen.getByRole('button', { pressed: true });
    expect(btn.querySelector('a')).toBeNull();
    await user.click(btn);
    expect(onTrader).toHaveBeenCalledWith(A);
  });
});
