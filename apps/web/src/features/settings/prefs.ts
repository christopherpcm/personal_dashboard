/**
 * Appearance preferences (plan.md §6.9): theme accent color (swaps --accent /
 * --accent-hover / --accent-soft CSS vars) and density (root font-size, so
 * every rem-based Tailwind size scales). Persisted in localStorage; applied
 * at boot by PrefsAndLockGate.
 */
import { useSyncExternalStore } from 'react';

export interface AccentOption {
  id: string;
  name: string;
  accent: string;
  hover: string;
  soft: string;
}

/**
 * Accent choices. Values come from the public Tailwind palette so their
 * provenance is documented and they are not any competitor's brand colour.
 * Indigo is the default (see index.css --accent).
 */
export const ACCENTS: AccentOption[] = [
  { id: 'blue', name: 'Indigo', accent: '#6366F1', hover: '#4F46E5', soft: '#272449' },
  { id: 'teal', name: 'Teal', accent: '#14B8A6', hover: '#0D9488', soft: '#123B38' },
  { id: 'green', name: 'Green', accent: '#4CAF83', hover: '#3D9970', soft: '#1E3A2E' },
  { id: 'purple', name: 'Purple', accent: '#8B5CF6', hover: '#7C3AED', soft: '#2E2447' },
  { id: 'orange', name: 'Orange', accent: '#F59E0B', hover: '#D97706', soft: '#3D2E14' },
  { id: 'red', name: 'Red', accent: '#E5484D', hover: '#D9534F', soft: '#3D1F22' },
];

export type Density = 'comfortable' | 'compact';

/** Color theme — dark is the §10.2 default and primary; light is a full mirror. */
export type Theme = 'dark' | 'light';

export interface Prefs {
  accentId: string;
  density: Density;
  theme: Theme;
}

const STORAGE_KEY = 'flowtick.prefs';
const DEFAULTS: Prefs = { accentId: 'blue', density: 'comfortable', theme: 'dark' };

let current: Prefs = load();
const listeners = new Set<() => void>();

function load(): Prefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    return {
      accentId: ACCENTS.some((a) => a.id === parsed.accentId)
        ? (parsed.accentId as string)
        : DEFAULTS.accentId,
      density: parsed.density === 'compact' ? 'compact' : 'comfortable',
      theme: parsed.theme === 'light' ? 'light' : 'dark',
    };
  } catch {
    return DEFAULTS;
  }
}

const DEFAULT_ACCENT: AccentOption = {
  id: 'blue',
  name: 'Indigo',
  accent: '#6366F1',
  hover: '#4F46E5',
  soft: '#272449',
};

export function applyPrefs(prefs: Prefs = current): void {
  const accent = ACCENTS.find((a) => a.id === prefs.accentId) ?? DEFAULT_ACCENT;
  const root = document.documentElement;
  // Theme first — swaps the whole §10.2 token block via the data-theme attribute.
  root.dataset.theme = prefs.theme;
  root.style.colorScheme = prefs.theme; // native controls (scrollbars, inputs) match

  root.style.setProperty('--accent', accent.accent);
  root.style.setProperty('--accent-hover', accent.hover);
  // The predefined `soft` values are tuned for dark; on light, derive a pale
  // tint of the accent so accent-soft chips stay legible (light bg, blue text).
  root.style.setProperty(
    '--accent-soft',
    prefs.theme === 'light' ? `color-mix(in srgb, ${accent.accent} 12%, #ffffff)` : accent.soft,
  );
  root.style.setProperty('--p-low', accent.accent); // low-priority flag follows accent
  root.style.fontSize = prefs.density === 'compact' ? '14px' : '16px';
  root.dataset.density = prefs.density;
}

export function setPrefs(patch: Partial<Prefs>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* private mode — apply without persisting */
  }
  applyPrefs(current);
  listeners.forEach((l) => l());
}

export function getPrefs(): Prefs {
  return current;
}

/** React binding. */
export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
