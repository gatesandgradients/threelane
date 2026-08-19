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
    // Both compilation units. `shared/` is the seam this feature is
    // tested at; `electron/` gets tests only where pure logic has been
    // pulled out of the process plumbing on purpose.
    include: ['shared/**/*.test.ts', 'electron/**/*.test.ts'],
    environment: 'node',
  },
});
