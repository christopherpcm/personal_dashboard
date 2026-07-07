/**
 * Global ⌘K / Ctrl+K hotkey + palette mount (plan.md §6.8). Wrapped around
 * <App/> in main.tsx. Only reacts when signed in (no palette on the login
 * screen).
 */
import { useEffect } from 'react';
import type { ReactNode } from 'react';

import { useAuth } from '../../auth/AuthContext';
import { CommandPalette } from './CommandPalette';
import { usePaletteStore } from './paletteStore';

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();

  useEffect(() => {
    if (status !== 'signedIn') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        usePaletteStore.getState().togglePalette();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status]);

  return (
    <>
      {children}
      {status === 'signedIn' && <CommandPalette />}
    </>
  );
}
