import type { StorybookConfig } from '@storybook/react-vite';

// Storybook for @degen/ui on port 6006 (00 §6): `pnpm --filter @degen/ui dev`.
const config: StorybookConfig = {
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-a11y'],
  framework: { name: '@storybook/react-vite', options: {} },
  core: { disableTelemetry: true },
  staticDirs: [{ from: '../../../brand/export', to: '/brand' }],
  viteFinal(cfg) {
    // motion ships "use client" directives that are meaningless in a static bundle.
    cfg.build ??= {};
    cfg.build.chunkSizeWarningLimit = 1500;
    cfg.build.rolldownOptions = {
      ...cfg.build.rolldownOptions,
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return;
        warn(warning);
      },
    };
    return cfg;
  },
};

export default config;
