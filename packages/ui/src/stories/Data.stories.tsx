import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState, type ReactNode } from 'react';
import { DEMO_CREATOR, DEMO_TA, NOW, demoToken, graduatedToken } from '../../fixtures/demo';
import {
  AddressLabel,
  CopyButton,
  EmojiAddress,
  TokenAvatar,
  TokenLabel,
} from '../components/labels';
import { Amount, Change, Compact, MonoValue, Price, TimeAgo } from '../components/numbers';
import { Sparkline } from '../components/Sparkline';
import { Badge } from '../components/feedback';

const meta: Meta = { title: 'Data/Values', tags: ['visual'] };
export default meta;

function LivePrice() {
  const [p, setP] = useState('0.000004231');
  useEffect(() => {
    const prices: [string, ...string[]] = [
      '0.000004231',
      '0.000004298',
      '0.000004187',
      '0.000004402',
    ];
    let i = 0;
    const id = setInterval(() => setP(prices[++i % prices.length] ?? prices[0]), 1200);
    return () => clearInterval(id);
  }, []);
  return <Price value={p} roll />;
}

function All() {
  return (
    <div style={{ display: 'grid', gap: 14, maxWidth: 640 }}>
      <Badge kind="DEMO" />
      <Row k="Price (subscript zeros)">
        <Price value="0.000004231" /> <Price value="0.04231" /> <Price value="1.5" />{' '}
        <Price value="12345.678" />
      </Row>
      <Row k="Price (roll)">
        <LivePrice />
      </Row>
      <Row k="Amount (base → display)">
        <Amount value="1500000" decimals={6} coin />{' '}
        <Amount value="123456789000000" decimals={6} format={{ compact: true }} />{' '}
        <Amount value="3" decimals={6} />
      </Row>
      <Row k="Change">
        <Change value="12.4" /> <Change value="-3.18" /> <Change value="0" />{' '}
        <Change value="124.6" pill />
      </Row>
      <Row k="Compact">
        <Compact value="1240" /> <Compact value="3400000" />{' '}
        <Compact value="1020000000" suffix="DEGEN" />
      </Row>
      <Row k="Time ago">
        <TimeAgo ts={NOW - 12_000} /> <TimeAgo ts={NOW - 4 * 60_000} />{' '}
        <TimeAgo ts={NOW - 3 * 3600_000} />
      </Row>
      <Row k="Mono">
        <MonoValue tone="dim">LOT 0042</MonoValue>
      </Row>
      <Row k="Address">
        <AddressLabel address={DEMO_CREATOR} />{' '}
        <AddressLabel address={DEMO_CREATOR} name="sapper" />{' '}
        <AddressLabel address={DEMO_CREATOR} label="Whale" tag={3} copy={false} />
      </Row>
      <Row k="TA">
        <AddressLabel address={DEMO_TA} kind="ta" />
      </Row>
      <Row k="Token">
        <TokenLabel token={demoToken} /> <TokenLabel token={graduatedToken} size="sm" />
      </Row>
      <Row k="Avatars">
        <TokenAvatar seed={DEMO_TA} size={44} /> <TokenAvatar seed="maw1other" size={32} />{' '}
        <TokenAvatar seed="x" size={20} />
        <TokenAvatar src="javascript:alert(1)" seed="unsafe-url-falls-back" size={32} />
      </Row>
      <Row k="Sparkline">
        <Sparkline values={['1', '1.2', '1.1', '1.5', '1.7']} label="up" />
        <Sparkline values={['2', '1.8', '1.9', '1.2']} label="down" />
        <Sparkline values={[]} />
      </Row>
      <Row k="Copy">
        <CopyButton value={DEMO_TA} label="Copy token address" size="md" />
      </Row>
    </div>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(84px, 180px) minmax(0, 1fr)',
        gap: 12,
        alignItems: 'center',
      }}
    >
      <span className="dg-mark">{k}</span>
      <span style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        {children}
      </span>
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <All />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <All />, parameters: { density: 'dense' } };
export const Loading: StoryObj = {
  render: () => (
    <div style={{ display: 'flex', gap: 12 }}>
      <Price value={null} /> <Amount value={null} decimals={6} /> <Change value={null} />{' '}
      <Compact value={null} />
    </div>
  ),
};

// The emoji form of an account address (02 §8.1); glyphs come from the system emoji font, so
// this story stays out of the visual baselines.
const DEMO_EMOJI = '🎨🍬🎩🛑🧶🍭🧀🎡🧺🦄🐛🐦🌴🐰🍩📮👕🍎💳☕🚒🐶';
export const EmojiAddresses: StoryObj = {
  tags: ['!visual'],
  render: () => (
    <div style={{ display: 'grid', gap: 14, maxWidth: 360 }}>
      <EmojiAddress emoji={DEMO_EMOJI} />
      <EmojiAddress emoji={DEMO_EMOJI} display="short" />
      <EmojiAddress emoji={DEMO_EMOJI} display="grid" />
    </div>
  ),
};
