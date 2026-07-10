/**
 * Rail sun/moon theme toggle (fix #3). Flips the persisted `theme` pref, which
 * applyPrefs() maps onto document.documentElement[data-theme] — restyling the
 * whole app via the §10.2 token blocks. Persisted like the accent pref.
 */
import { Moon, Sun } from 'lucide-react';

import { setPrefs, usePrefs } from '../../features/settings/prefs';

const railBtn =
  'flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text';

export function ThemeToggleRailButton() {
  const theme = usePrefs().theme;
  const next = theme === 'dark' ? 'light' : 'dark';
  const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <button
      title={label}
      aria-label={label}
      onClick={() => setPrefs({ theme: next })}
      className={railBtn}
    >
      {theme === 'dark' ? <Sun size={19} strokeWidth={2} /> : <Moon size={19} strokeWidth={2} />}
    </button>
  );
}
