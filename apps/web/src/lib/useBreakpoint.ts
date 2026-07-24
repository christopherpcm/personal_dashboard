import { useSyncExternalStore } from 'react';

export type Tier = 'phone' | 'tablet' | 'desktop';

/**
 * Resolve the current responsive tier from `window.matchMedia`.
 * SSR/first-paint safe: with no `window` (or no `matchMedia`) we default to
 * `desktop` so the server render matches today's desktop-only layout.
 * Tiers: phone `<640`, tablet `640–1023`, desktop `≥1024` (Tailwind sm/lg).
 */
export function currentTier(): Tier {
  if (typeof window === 'undefined' || !window.matchMedia) return 'desktop';
  if (window.matchMedia('(min-width: 1024px)').matches) return 'desktop';
  if (window.matchMedia('(min-width: 640px)').matches) return 'tablet';
  return 'phone';
}

function subscribe(cb: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const mqls = [window.matchMedia('(min-width: 640px)'), window.matchMedia('(min-width: 1024px)')];
  mqls.forEach((m) => m.addEventListener('change', cb));
  return () => mqls.forEach((m) => m.removeEventListener('change', cb));
}

export function useBreakpoint(): {
  tier: Tier;
  isPhone: boolean;
  isTablet: boolean;
  isDesktop: boolean;
} {
  const tier = useSyncExternalStore(subscribe, currentTier, () => 'desktop' as Tier);
  return { tier, isPhone: tier === 'phone', isTablet: tier === 'tablet', isDesktop: tier === 'desktop' };
}
