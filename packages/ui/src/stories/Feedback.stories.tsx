import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '../components/Button';
import {
  BADGES,
  Badge,
  EmptyState,
  ErrorState,
  LiveDot,
  NotchedCard,
  Skeleton,
  SkeletonText,
  StencilLabel,
  type BadgeKind,
} from '../components/feedback';

const meta: Meta = { title: 'Base/Feedback', tags: ['visual'] };
export default meta;

function All() {
  return (
    <div style={{ display: 'grid', gap: 20, maxWidth: 640 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {(Object.keys(BADGES) as BadgeKind[]).map((k) => (
          <Badge key={k} kind={k} />
        ))}
      </div>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <StencilLabel tone="chem" dot>
          LIVE
        </StencilLabel>
        <StencilLabel tone="wait" dot>
          RECONNECTING
        </StencilLabel>
        <StencilLabel>LOT 0042</StencilLabel>
        <LiveDot />
        <LiveDot status="reconnecting" />
        <LiveDot status="offline" />
      </div>
      <NotchedCard title="Bonding curve" marking="UNIT-03" strong>
        <p style={{ margin: 0, color: 'var(--bone-dim)' }}>
          Crate corners, 1px line, strong border for the focused block.
        </p>
      </NotchedCard>
      <NotchedCard title="Loading">
        <SkeletonText lines={3} />
        <Skeleton height={120} style={{ marginTop: 12 }} />
      </NotchedCard>
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <All />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <All />, parameters: { density: 'dense' } };
export const Empty: StoryObj = {
  render: () => (
    <EmptyState
      phrase="Nothing deployed yet."
      hint="Deploy the first coin of the trench."
      action={<Button variant="primary">Deploy coin</Button>}
    />
  ),
};
export const Errored: StoryObj = {
  name: 'Error',
  render: () => (
    <ErrorState message="Indexer API did not answer in 10 s." onRetry={() => undefined} />
  ),
};
export const Loading: StoryObj = { render: () => <SkeletonText lines={5} /> };
