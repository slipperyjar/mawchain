import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { DEMO_CREATOR, demoMsgs } from '../../fixtures/demo';
import { Button } from '../components/Button';
import { ConnectWalletModal, WalletButton, type WalletId } from '../components/wallet';
import { TxReview } from '../components/tx';
import { NotchedCard } from '../components/feedback';

const meta: Meta = { title: 'Wallet/Connect & Review' };
export default meta;

function Buttons() {
  const [acc, setAcc] = useState<{ address: string; name: string | null } | null>(null);
  const [open, setOpen] = useState(false);
  const [connecting, setConnecting] = useState<WalletId | null>(null);
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <WalletButton
        account={acc}
        balance="1234567890"
        onConnect={() => setOpen(true)}
        onDisconnect={() => setAcc(null)}
      />
      <WalletButton
        account={{ address: DEMO_CREATOR, name: 'sapper' }}
        balance="98000000"
        onConnect={() => undefined}
        onDisconnect={() => undefined}
      />
      <WalletButton
        account={null}
        connecting
        onConnect={() => undefined}
        onDisconnect={() => undefined}
      />
      <ConnectWalletModal
        open={open}
        onClose={() => setOpen(false)}
        connecting={connecting}
        availability={{ degen: true, keplr: true, leap: false }}
        onSelect={(id) => {
          setConnecting(id);
          setTimeout(() => {
            setConnecting(null);
            setOpen(false);
            setAcc({ address: DEMO_CREATOR, name: null });
          }, 900);
        }}
      />
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <Buttons />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Buttons />, parameters: { density: 'dense' } };
export const PickerOpen: StoryObj = {
  tags: ['visual'],
  render: () => (
    <ConnectWalletModal
      open
      onClose={() => undefined}
      onSelect={() => undefined}
      availability={{ degen: false, keplr: true, leap: false }}
      error="Request rejected in wallet."
    />
  ),
};
export const Review: StoryObj = {
  tags: ['visual'],
  render: () => (
    <NotchedCard title="Review transaction" marking="[ SIGN ]" style={{ maxWidth: 520 }}>
      <TxReview
        messages={demoMsgs}
        fee={{ amount: '2500', gas: '250000' }}
        memo="degen:app=pump;v=1"
      />
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <Button variant="ghost">Reject</Button>
        <Button variant="primary">Approve</Button>
      </div>
    </NotchedCard>
  ),
};
export const ReviewLoading: StoryObj = {
  name: 'Review · Loading',
  render: () => <TxReview messages={null} loading />,
};
export const ReviewEmpty: StoryObj = {
  name: 'Review · Empty',
  render: () => <TxReview messages={[]} />,
};
export const ReviewError: StoryObj = {
  name: 'Review · Error',
  render: () => <TxReview messages={null} error="Unsupported sign mode." />,
};
