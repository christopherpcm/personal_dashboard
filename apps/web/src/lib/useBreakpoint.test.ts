import { afterEach, describe, expect, it, vi } from 'vitest';

import { currentTier } from './useBreakpoint';

/**
 * Stub a fixed viewport width by faking `window.matchMedia` so a
 * `(min-width: Npx)` query matches iff the width is >= N. This exercises the
 * exact tier boundaries the hook resolves without pulling in a DOM renderer.
 */
function mockWidth(px: number) {
  vi.stubGlobal('window', {
    matchMedia: (q: string) => {
      const min = Number(/min-width:\s*(\d+)px/.exec(q)?.[1] ?? 0);
      return {
        matches: px >= min,
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        onchange: null,
        dispatchEvent: () => false,
      };
    },
  });
}

describe('useBreakpoint', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('375 -> phone', () => {
    mockWidth(375);
    expect(currentTier()).toBe('phone');
  });
  it('800 -> tablet', () => {
    mockWidth(800);
    expect(currentTier()).toBe('tablet');
  });
  it('1280 -> desktop', () => {
    mockWidth(1280);
    expect(currentTier()).toBe('desktop');
  });
  it('no window -> desktop (SSR-safe default)', () => {
    vi.stubGlobal('window', undefined);
    expect(currentTier()).toBe('desktop');
  });
});
