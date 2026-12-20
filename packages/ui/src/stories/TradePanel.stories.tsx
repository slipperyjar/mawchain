import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { demoQuote, demoToken, graduatedToken } from '../../fixtures/demo';
import { Badge, NotchedCard } from '../components/feedback';
import {
  DEFAULT_PRESETS,
  TradePanel,
  type TradePanelProps,
  type TradePresets,
} from '../components/TradePanel';
import { txToast } from '../components/tx';

const meta: Meta = { title: 'Trade/TradePanel', tags: ['visual'] };
export default meta;

function Panel(p: Partial<TradePanelProps>) {
  const [slip, setSlip] = useState(100);
  const [presets, setPresets] = useState<TradePresets>(DEFAULT_PRESETS);
  return (
    <NotchedCard strong style={{ maxWidth: 380 }} marking={<Badge kind="DEMO" />}>
      <TradePanel
        token={demoToken}
        connected
        onConnect={() => undefined}
        balances={{ quote: '250000000', token: '5000000000000' }}
        onQuote={demoQuote}
        onSubmit={async () => {
          const t = txToast.pending();
          await new Promise((r) => setTimeout(r, 900));
          t.confirmed({
            height: 1204332,
            hash: 'F00DBABE00000000000000000000000000000000000000000000000000000001',
          });
        }}
        slippageBps={slip}
        onSlippageChange={setSlip}
        presets={presets}
        onPresetsChange={setPresets}
        curveOnly
        swapHref="#swap"
        {...p}
      />
    </NotchedCard>
  );
}

export const Comfort: StoryObj = { render: () => <Panel />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Panel />, parameters: { density: 'dense' } };
export const Disconnected: StoryObj = {
  render: () => <Panel connected={false} balances={{ quote: null, token: null }} />,
};
export const Graduated: StoryObj = { render: () => <Panel token={graduatedToken} /> };
export const Paused: StoryObj = { render: () => <Panel disabledReason="Trading paused" /> };
export const QuoteError: StoryObj = {
  name: 'Error',
  render: () => <Panel onQuote={() => Promise.reject(new Error('Quote service unreachable'))} />,
};
export const Loading: StoryObj = {
  render: () => <Panel onQuote={() => new Promise(() => undefined)} />,
};
