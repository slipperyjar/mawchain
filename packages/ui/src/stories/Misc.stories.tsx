import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button } from '../components/Button';
import { BootSequence, SoundToggle } from '../components/misc';

const meta: Meta = { title: 'Misc/Sound & Boot' };
export default meta;

function Demo() {
  const [run, setRun] = useState(0);
  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
      <SoundToggle />
      <SoundToggle variant="switch" />
      <Button onClick={() => setRun((n) => n + 1)}>Replay boot</Button>
      {run > 0 && <BootSequence key={run} height={1204331} force />}
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <Demo />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Demo />, parameters: { density: 'dense' } };
