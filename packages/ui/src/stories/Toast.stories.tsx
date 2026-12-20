import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect } from 'react';
import { Button } from '../components/Button';
import { toast } from '../components/toast';
import { txToast } from '../components/tx';

const meta: Meta = { title: 'Base/Toast' };
export default meta;

function Demo() {
  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
      <Button onClick={() => toast.success('Copied')}>Success</Button>
      <Button
        onClick={() => toast.error('Price moved', { description: 'Increase slippage or retry' })}
      >
        Error
      </Button>
      <Button onClick={() => toast.info('Hold the line — syncing…')}>Info</Button>
      <Button
        variant="primary"
        onClick={() => {
          const t = txToast.pending();
          setTimeout(
            () =>
              t.confirmed({
                height: 1204331,
                hash: 'A1B2C3D4E5F60718293A4B5C6D7E8F90A1B2C3D4E5F60718293A4B5C6D7E8F9',
              }),
            1500,
          );
        }}
      >
        Tx confirmed
      </Button>
      <Button
        variant="sell"
        onClick={() => {
          const t = txToast.pending();
          setTimeout(
            () => t.failed({ title: 'Not enough DEGEN', hint: 'Get test DEGEN from the faucet' }),
            1500,
          );
        }}
      >
        Tx failed
      </Button>
    </div>
  );
}

function States() {
  useEffect(() => {
    toast.dismiss();
    txToast.pending();
    toast.success('Confirmed in block 1,204,331', {
      mark: '[ TX ]',
      duration: 0,
      action: { label: 'View in Scan', href: '#scan' },
    });
    toast.error('Failed: Price moved', {
      description: 'Increase slippage or retry',
      duration: 0,
      mark: '[ TX ]',
    });
    return () => toast.dismiss();
  }, []);
  return <p style={{ color: 'var(--bone-faint)' }}>Pending → confirmed / failed (03 §8.6)</p>;
}

export const Comfort: StoryObj = { render: () => <Demo />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Demo />, parameters: { density: 'dense' } };
export const TxStates: StoryObj = { tags: ['visual'], render: () => <States /> };
