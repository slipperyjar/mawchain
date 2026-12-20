import type { Meta, StoryObj } from '@storybook/react-vite';
import { Copy, Rocket, Trash2 } from 'lucide-react';
import { Button, IconButton, type ButtonVariant } from '../components/Button';

const meta: Meta<typeof Button> = {
  title: 'Base/Button',
  component: Button,
  tags: ['visual'],
  args: { children: 'Deploy coin', variant: 'primary', size: 'md' },
};
export default meta;
type S = StoryObj<typeof Button>;

const VARIANTS: Array<[ButtonVariant, string]> = [
  ['primary', 'Deploy coin'],
  ['buy', 'Buy'],
  ['sell', 'Sell'],
  ['secondary', 'Make offer'],
  ['ghost', 'Cancel'],
  ['danger', 'Disconnect'],
];

function All() {
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {(['sm', 'md', 'lg'] as const).map((size) => (
        <div
          key={size}
          style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}
        >
          {VARIANTS.map(([v, label]) => (
            <Button key={v} variant={v} size={size}>
              {label}
            </Button>
          ))}
        </div>
      ))}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="primary" icon={<Rocket size={16} strokeWidth={1.5} />}>
          Deploy coin
        </Button>
        <Button variant="primary" disabled>
          Disabled
        </Button>
        <IconButton label="Copy">
          <Copy size={18} strokeWidth={1.5} />
        </IconButton>
        <IconButton label="Delete" variant="secondary">
          <Trash2 size={18} strokeWidth={1.5} />
        </IconButton>
      </div>
      <Button variant="buy" size="lg" block>
        Buy TRNCH
      </Button>
    </div>
  );
}

export const Playground: S = {};
export const Comfort: S = { render: () => <All />, parameters: { density: 'comfort' } };
export const Dense: S = { render: () => <All />, parameters: { density: 'dense' } };
export const Loading: S = {
  render: () => (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
      {VARIANTS.map(([v, label]) => (
        <Button key={v} variant={v} loading>
          {label}
        </Button>
      ))}
    </div>
  ),
};
