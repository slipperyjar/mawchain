import type { Meta, StoryObj } from '@storybook/react-vite';
import type { Trade } from '@degen/types';
import { useEffect, useState } from 'react';
import { demoTrades } from '../../fixtures/demo';
import { TradeFeed } from '../components/TradeFeed';

const meta: Meta = { title: 'Data/TradeFeed', tags: ['visual'] };
export default meta;

const trades = demoTrades(60);
const whale = trades[2]?.trader ?? '';
const tracked = { [whale]: { label: 'Whale', tag: 3 } };

function Live() {
  const [list, setList] = useState<Trade[]>(() => demoTrades(30));
  useEffect(() => {
    let n = 0;
    const id = setInterval(() => {
      n++;
      const next = demoTrades(1, 300 + n)[0];
      if (next) setList((l) => [{ ...next, id: `live-${n}`, ts: Date.now() }, ...l].slice(0, 200));
    }, 1500);
    return () => clearInterval(id);
  }, []);
  return <TradeFeed trades={list} tokenDecimals={6} tokenSymbol="TRNCH" tracked={tracked} />;
}

export const Comfort: StoryObj = {
  parameters: { density: 'comfort' },
  render: () => (
    <TradeFeed trades={trades} tokenDecimals={6} tokenSymbol="TRNCH" tracked={tracked} />
  ),
};
export const Dense: StoryObj = {
  parameters: { density: 'dense' },
  render: () => (
    <TradeFeed trades={trades} tokenDecimals={6} tokenSymbol="TRNCH" showMcap tracked={tracked} />
  ),
};
export const LiveFeed: StoryObj = { tags: ['!visual'], render: () => <Live /> };
export const Loading: StoryObj = {
  render: () => <TradeFeed trades={null} loading tokenDecimals={6} tokenSymbol="TRNCH" />,
};
export const Empty: StoryObj = {
  render: () => <TradeFeed trades={[]} tokenDecimals={6} tokenSymbol="TRNCH" />,
};
export const Errored: StoryObj = {
  name: 'Error',
  render: () => (
    <TradeFeed
      trades={null}
      error="Feed disconnected."
      onRetry={() => undefined}
      tokenDecimals={6}
      tokenSymbol="TRNCH"
    />
  ),
};
