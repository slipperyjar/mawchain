import type { Meta, StoryObj } from '@storybook/react-vite';
import { CoinIcon, Lockup, Mark, TopoBackground, Wordmark } from '../brand/index';
import { Insignia } from '../insignia/Insignia';
import { INSIGNIA, type InsigniaApp } from '../insignia/paths';

const meta: Meta = { title: 'Brand/Kit', tags: ['visual'] };
export default meta;

function Kit() {
  const apps = Object.keys(INSIGNIA) as InsigniaApp[];
  return (
    <div style={{ display: 'grid', gap: 32 }}>
      <section style={{ display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
        <Mark size={64} />
        <Wordmark height={40} />
        <Lockup height={28} />
        <span
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--khaki)' }}
        >
          <CoinIcon size={24} title="DEGEN" /> <CoinIcon size={14} />
        </span>
      </section>
      <section>
        <p className="dg-mark">[ INSIGNIA · 24 GRID · 1.5 STROKE ]</p>
        <ul
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))',
            gap: 12,
            padding: 0,
            listStyle: 'none',
          }}
        >
          {apps.map((a) => (
            <li
              key={a}
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}
            >
              <span className="dg-patch">
                <Insignia app={a} size={24} />
              </span>
              <Insignia app={a} size={16} tone="khaki" title={null} />
              <span style={{ fontSize: 13, color: 'var(--bone-dim)' }}>{INSIGNIA[a].label}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <Kit />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Kit />, parameters: { density: 'dense' } };

export const Topography: StoryObj = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <div
      style={{
        position: 'relative',
        height: 480,
        overflow: 'hidden',
        display: 'grid',
        placeItems: 'center',
      }}
    >
      <TopoBackground seed="hub" glow={{ x: 50, y: 45 }} />
      <h1
        className="dg-display"
        style={{ position: 'relative', fontSize: 'var(--fs-hero)', margin: 0, lineHeight: 0.9 }}
      >
        Hold the line
      </h1>
    </div>
  ),
};
