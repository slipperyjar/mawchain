import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SegmentedControl, Tabs } from '../components/Tabs';

const meta: Meta = { title: 'Base/Tabs', tags: ['visual'] };
export default meta;

function Demo() {
  const [tab, setTab] = useState<'trades' | 'holders' | 'comments'>('trades');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [tf, setTf] = useState('1m');
  return (
    <div style={{ display: 'grid', gap: 20, maxWidth: 520 }}>
      <Tabs
        label="Token sections"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'trades', label: 'Trades', badge: '1.2K' },
          { id: 'holders', label: 'Holders', badge: '412' },
          { id: 'comments', label: 'Comments' },
        ]}
        renderPanel={(id) => <p style={{ color: 'var(--bone-dim)' }}>Panel: {id}</p>}
      />
      <Tabs
        label="Side"
        variant="boxed"
        fill
        value={side}
        onChange={setSide}
        items={[
          { id: 'buy', label: 'Buy', tone: 'up' },
          { id: 'sell', label: 'Sell', tone: 'down' },
        ]}
      />
      <SegmentedControl
        label="Timeframe"
        value={tf}
        onChange={setTf}
        options={['1s', '15s', '1m', '5m', '1h', '1d'].map((v) => ({ value: v, label: v }))}
      />
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <Demo />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Demo />, parameters: { density: 'dense' } };
