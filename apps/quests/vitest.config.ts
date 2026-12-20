import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
    // UI tests opt into jsdom with a `// @vitest-environment jsdom` header;
    // the SQL and function suites share one scratch database, so files run one at a time
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
