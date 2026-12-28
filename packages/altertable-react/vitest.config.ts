import { fileURLToPath } from 'node:url';

import { mergeConfig } from 'vitest/config';

import base from '../../vitest.base';

export default mergeConfig(base, {
  resolve: {
    alias: {
      // Test against the core source: a build is not needed and cannot be stale.
      '@altertable/altertable-js': fileURLToPath(
        new URL('../altertable-js/src/index.ts', import.meta.url)
      ),
    },
  },
  test: {
    coverage: {
      exclude: ['src/index.ts'],
    },
    environment: 'jsdom',
    setupFiles: ['../../test-utils/setup.ts'],
  },
});
