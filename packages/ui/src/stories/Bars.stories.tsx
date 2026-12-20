import type { Meta, StoryObj } from '@storybook/react-vite';
import { demoHolders } from '../../fixtures/demo';
import { DepthBar, HolderBars, ProgressBar } from '../components/bars';

const meta: Meta = { title: 'Data/Bars', tags: ['visual'] };
export default meta;

function All() {
  return (
    <div style={{ display: 'grid', gap: 20, maxWidth: 520 }}>
      <ProgressBar valueBps={6425} />
      <ProgressBar valueBps={10000} complete />
      <DepthBar buy={1402} sell={977} />
      <HolderBars holders={demoHolders} />
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <All />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <All />, parameters: { density: 'dense' } };
export const Loading: StoryObj = { render: () => <HolderBars holders={null} loading /> };
export const Empty: StoryObj = { render: () => <HolderBars holders={[]} /> };
export const Errored: StoryObj = {
  name: 'Error',
  render: () => (
    <HolderBars holders={null} error="Holders unavailable." onRetry={() => undefined} />
  ),
};
