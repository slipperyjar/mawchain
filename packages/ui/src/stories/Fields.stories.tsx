import type { Meta, StoryObj } from '@storybook/react-vite';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { Checkbox, Input, Select, Switch, Textarea } from '../components/fields';

const meta: Meta = { title: 'Base/Fields', tags: ['visual'] };
export default meta;

function Form({ error = false }: { error?: boolean }) {
  const [name, setName] = useState('Trench Rat');
  const [desc, setDesc] = useState('Digs at night.');
  const [on, setOn] = useState(true);
  const [ok, setOk] = useState(false);
  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 420 }}>
      <Input
        label="Coin name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        hint="Up to 32 characters"
        error={error ? 'Name is taken' : undefined}
      />
      <Input
        label="Search"
        hideLabel
        placeholder="Search token, address, name"
        prefix={<Search size={16} strokeWidth={1.5} />}
      />
      <Input label="Recipient" mono placeholder="maw1…" aside="anon.degen → maw1qx8k…k9p4" />
      <Textarea
        label="Description"
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
        maxLength={280}
        showCount
      />
      <Select
        label="Window"
        defaultValue="h24"
        options={[
          { value: 'm5', label: '5 minutes' },
          { value: 'h1', label: '1 hour' },
          { value: 'h24', label: '24 hours' },
        ]}
      />
      <Switch checked={on} onChange={setOn} label="Hotkeys" />
      <Checkbox checked={ok} onChange={setOk} label="I understand tokens have no value" />
      <Input label="Disabled" disabled value="degen-testnet-1" readOnly />
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <Form />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Form />, parameters: { density: 'dense' } };
export const Errored: StoryObj = { name: 'Error', render: () => <Form error /> };
