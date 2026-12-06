import { defineConfig } from 'vitest/config';

/**
 * The plugin's specs, which run in the test workflow, on each pull request and each push to main,
 * in Node, as a site's server runs the plugin's server half; the page's half is read there with the
 * SDK mocked. Each test file loads in an environment stripped of credentials
 * (`test/no-credentials.ts`).
 */
export default defineConfig({
  test: {
    environment: 'node',
    // Each test starts from the real implementations, whatever a test before it spied on.
    restoreMocks: true,
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    setupFiles: ['./test/no-credentials.ts'],
  },
});
