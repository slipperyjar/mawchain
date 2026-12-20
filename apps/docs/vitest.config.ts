import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __DOCS_ENV__: JSON.stringify('testnet') },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
