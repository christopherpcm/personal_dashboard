/**
 * Left slide-in navigation drawer (plan Phase 2, Task 2.2) used on the phone and
 * tablet tiers. Renders the existing `<Sidebar/>` tree inside an overlay with a
 * scrim; opens/closes off the shared `navDrawerOpen` uiStore flag. Closes on
 * Esc, scrim tap, and route navigation (a click anywhere inside the sidebar
 * tree). Focus is trapped via the existing `useFocusTrap`. Mounted by
 * ResponsiveShell on phone/tablet only — desktop never renders it.
 */
import { useRef } from 'react';

import { useFocusTrap } from '../../lib/a11y/focusTrap';
import { useUiStore } from '../../store/uiStore';
import { Sidebar } from '../sidebar/Sidebar';

export function NavDrawer() {
  const open = useUiStore((s) => s.navDrawerOpen);
  const setOpen = useUiStore((s) => s.setNavDrawerOpen);
  const panelRef = useRef<HTMLDivElement>(null);

  // Esc + outside-click (scrim) close, Tab cycles inside, focus restores.
  useFocusTrap(panelRef, open, () => setOpen(false));

  return (
    <div
      className={`fixed inset-0 z-50 ${open ? '' : 'pointer-events-none'}`}
      aria-hidden={open ? undefined : true}
    >
      {/* Scrim */}
      <div
        className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={() => setOpen(false)}
      />
      {/* Panel. `w-[280px] max-w-[85vw]` plus the `[&>aside]` override keeps the
          Sidebar (a fixed `w-[280px] shrink-0` aside, sized for desktop) from
          overflowing narrow viewports — below ~330px the 85vw cap is smaller
          than 280px. Desktop never mounts the drawer, so Sidebar is untouched. */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
        className={`absolute inset-y-0 left-0 flex h-full w-[280px] max-w-[85vw] pb-[env(safe-area-inset-bottom)] transition-transform duration-200 ease-out [&>aside]:min-w-0 [&>aside]:w-full ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        onClick={(e) => {
          // A tap on a nav link inside the sidebar closes the drawer.
          if ((e.target as HTMLElement).closest('a')) setOpen(false);
        }}
      >
        <Sidebar />
      </div>
    </div>
  );
}
