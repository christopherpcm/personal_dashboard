import { defineConfig } from 'vitest/config';

// Web unit tests run in the default `node` environment: the only test so far
// (useBreakpoint) stubs `window.matchMedia` itself, so no jsdom dep is needed.
export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
