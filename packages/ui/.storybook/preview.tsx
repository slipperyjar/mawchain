import type { Decorator, Preview } from '@storybook/react-vite';
import '../src/styles/index.css';
import { Toaster } from '../src/components/toast';

type Density = 'dense' | 'comfort';

/** Density per story (`parameters.density`) or from the toolbar; mirrors `<html data-density>` (03 §7). */
const withDensity: Decorator = (Story, ctx) => {
  const density =
    ((ctx.parameters.density as Density | undefined) ?? (ctx.globals.density as Density)) ||
    'comfort';
  // set during render so the story mounts with the right density (no resize after mount)
  document.documentElement.dataset.density = density;
  const layout = (ctx.parameters.layout as string | undefined) ?? 'padded';
  return (
    <div
      className={layout === 'fullscreen' ? undefined : 'sb-pad'}
      style={layout === 'fullscreen' ? undefined : { padding: 16 }}
    >
      <Story />
      {!ctx.parameters.noToaster && <Toaster />}
    </div>
  );
};

const preview: Preview = {
  decorators: [withDensity],
  globalTypes: {
    density: {
      description: 'Density (03 §7)',
      toolbar: {
        title: 'Density',
        icon: 'component',
        items: [
          { value: 'comfort', title: 'Comfort' },
          { value: 'dense', title: 'Dense' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { density: 'comfort' },
  parameters: {
    layout: 'padded',
    backgrounds: { disable: true },
    controls: { expanded: true },
    a11y: { test: 'error' },
    viewport: {
      options: {
        mobile390: {
          name: 'Mobile 390×844',
          styles: { width: '390px', height: '844px' },
          type: 'mobile',
        },
        tablet: {
          name: 'Tablet 834×1112',
          styles: { width: '834px', height: '1112px' },
          type: 'tablet',
        },
        desktop: {
          name: 'Desktop 1440×900',
          styles: { width: '1440px', height: '900px' },
          type: 'desktop',
        },
      },
    },
  },
};

export default preview;
