import type { Meta, StoryObj } from '@storybook/react-vite';
import { DEMO_CURVE, DEMO_TA, GRADUATED_TA, demoToken } from '../../fixtures/demo';
import { Badge, NotchedCard } from '../components/feedback';
import { OpenIn, RiskPanel, TokenHeader } from '../components/token';
import { ProgressBar } from '../components/bars';

const meta: Meta = { title: 'Trade/Token', tags: ['visual'] };
export default meta;

function All() {
  return (
    <div style={{ display: 'grid', gap: 20, maxWidth: 960 }}>
      <TokenHeader token={demoToken} badges={<Badge kind="DEMO" />} />
      <ProgressBar valueBps={DEMO_CURVE.progressBps} />
      <OpenIn ta={DEMO_TA} origin="launchpad" status="curve" current="pump" />
      <OpenIn ta={GRADUATED_TA} origin="launchpad" status="graduated" />
      <NotchedCard style={{ maxWidth: 360 }}>
        <RiskPanel risk={demoToken.stats.risk} />
      </NotchedCard>
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <All />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <All />, parameters: { density: 'dense' } };
export const Loading: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 20, maxWidth: 960 }}>
      <TokenHeader token={null} loading />
      <RiskPanel risk={null} loading />
    </div>
  ),
};
export const Flags: StoryObj = {
  render: () => (
    <NotchedCard style={{ maxWidth: 360 }}>
      <RiskPanel
        risk={{
          creatorPct: '22',
          top10Pct: '61',
          snipers: 19,
          snipersPct: '17.5',
          bundlePct: '30',
          insidersPct: '12',
          creatorSold: true,
        }}
      />
    </NotchedCard>
  ),
};
