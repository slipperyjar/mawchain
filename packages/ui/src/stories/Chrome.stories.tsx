import type { Meta, StoryObj } from '@storybook/react-vite';
import { CHAIN } from '@degen/config';
import { Activity, Home, Plus, Rocket, User } from 'lucide-react';
import { useState } from 'react';
import {
  DEMO_CREATOR,
  DEMO_TA,
  demoCandles,
  demoQuote,
  demoSearch,
  demoToken,
  demoTrades,
} from '../../fixtures/demo';
import { CandleChart } from '../components/CandleChart';
import { AppShell, Footer, NetworkPill, TestnetBar } from '../components/chrome';
import { CommandPalette } from '../components/CommandPalette';
import { Badge, NotchedCard } from '../components/feedback';
import { TradeFeed } from '../components/TradeFeed';
import { TradePanel } from '../components/TradePanel';
import { OpenIn, TokenHeader } from '../components/token';
import { WalletButton } from '../components/wallet';

const meta: Meta = { title: 'Chrome/AppShell', parameters: { layout: 'fullscreen' } };
export default meta;

const tabs = [
  { href: '#home', label: 'Home', icon: <Home size={20} strokeWidth={1.5} />, active: true },
  { href: '#create', label: 'Create', icon: <Plus size={20} strokeWidth={1.5} /> },
  { href: '#live', label: 'Live', icon: <Activity size={20} strokeWidth={1.5} /> },
  { href: '#me', label: 'Profile', icon: <User size={20} strokeWidth={1.5} /> },
];

function Shell({ status = 'live' as const }: { status?: 'live' | 'reconnecting' | 'offline' }) {
  const [slip, setSlip] = useState(100);
  return (
    <AppShell
      app="pump"
      network={{ chainId: CHAIN.chainIds.testnet, height: 1204331, status }}
      wallet={
        <WalletButton
          account={{ address: DEMO_CREATOR, name: null }}
          balance="250000000"
          onConnect={() => undefined}
          onDisconnect={() => undefined}
        />
      }
      search={demoSearch}
      tabs={tabs}
      nav={
        <>
          <a href="#board" aria-current="page">
            Board
          </a>
          <a href="#create">
            <Rocket size={14} strokeWidth={1.5} style={{ display: 'inline', marginRight: 4 }} />
            Deploy coin
          </a>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 16, padding: 16, maxWidth: 1280, margin: '0 auto' }}>
        <TokenHeader token={demoToken} badges={<Badge kind="DEMO" />} />
        <OpenIn ta={DEMO_TA} origin="launchpad" status="curve" current="pump" />
        <div
          style={{
            display: 'grid',
            gap: 16,
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          }}
        >
          <CandleChart candles={demoCandles(120)} timeframe="1m" height={300} />
          <NotchedCard strong>
            <TradePanel
              token={demoToken}
              connected
              onConnect={() => undefined}
              balances={{ quote: '250000000', token: '0' }}
              onQuote={demoQuote}
              onSubmit={async () => undefined}
              slippageBps={slip}
              onSlippageChange={setSlip}
              curveOnly
            />
          </NotchedCard>
        </div>
        <TradeFeed trades={demoTrades(30)} tokenDecimals={6} tokenSymbol="TRNCH" height={320} />
      </div>
    </AppShell>
  );
}

export const Comfort: StoryObj = {
  tags: ['visual'],
  render: () => <Shell />,
  parameters: { density: 'comfort', noToaster: true },
};
export const Dense: StoryObj = {
  render: () => <Shell />,
  parameters: { density: 'dense', noToaster: true },
};
export const Reconnecting: StoryObj = {
  render: () => <Shell status="reconnecting" />,
  parameters: { noToaster: true },
};

export const Pieces: StoryObj = {
  tags: ['visual'],
  render: () => (
    <div style={{ display: 'grid', gap: 16 }}>
      <TestnetBar chainId={CHAIN.chainIds.testnet} height={1204331} />
      <div style={{ display: 'flex', gap: 12, padding: '0 16px' }}>
        <NetworkPill status="live" height={1204331} />
        <NetworkPill status="reconnecting" height={1204331} />
        <NetworkPill status="offline" height={null} />
      </div>
      <Footer />
    </div>
  ),
};

function Palette() {
  const [open, setOpen] = useState(true);
  return (
    <div style={{ padding: 16 }}>
      <button type="button" className="dg-searchbtn" onClick={() => setOpen(true)}>
        Search
      </button>
      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        search={demoSearch}
        onSelect={() => undefined}
      />
    </div>
  );
}
export const SearchPalette: StoryObj = { name: 'Command palette', render: () => <Palette /> };
