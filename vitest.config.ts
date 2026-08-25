import { defineConfig } from 'vitest/config';
import path from 'node:path';

/**
 * Vitest reuses the build's path aliases but not its plugins — the
 * electron plugin in vite.config.ts spawns a desktop app, which is not
 * something a unit test run should do.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  test: {
    // All three compilation units. `shared/` is the seam captions are
    // tested at; `electron/` and `src/` get tests only where pure logic
    // has been pulled out of the process plumbing or out of a component
    // on purpose. `.test.ts` and not `.tsx`: a file that needs to render
    // is a file this run can't help with, and there is no jsdom here.
    include: [
      'shared/**/*.test.ts',
      'electron/**/*.test.ts',
      'src/**/*.test.ts',
    ],
    environment: 'node',
  },
});
