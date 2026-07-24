/**
 * Top bar for the phone + tablet tiers (plan Phase 2, Task 2.2). A hamburger
 * toggles the shared `navDrawerOpen` (opens `<NavDrawer/>`), a section title
 * reflects the current route, and the same search / notifications / profile
 * trigger components that live in the desktop IconRail are reused on the right.
 * Mounted by ResponsiveShell; desktop keeps the IconRail instead.
 */
import { Menu } from 'lucide-react';
import { useLocation } from 'react-router-dom';

import { NotificationsBell } from '../../features/notifications/NotificationsBell';
import { SearchRailButton } from '../../features/palette/SearchRailButton';
import { ProfileMenu } from '../../features/profile/ProfileMenu';
import { useUiStore } from '../../store/uiStore';

/** Map the current pathname to a human section title. */
function sectionTitle(pathname: string): string {
  const exact: Record<string, string> = {
    '/today': 'Today',
    '/next7': 'Next 7 Days',
    '/inbox': 'Inbox',
    '/mywork': 'My Work',
    '/calendar': 'Calendar',
    '/projects': 'Projects',
    '/completed': 'Completed',
    '/trash': 'Trash',
    '/habits': 'Habits',
    '/focus': 'Focus',
    '/stats': 'Statistics',
    '/settings': 'Settings',
  };
  if (exact[pathname]) return exact[pathname];
  if (pathname.startsWith('/project/')) return 'Project';
  if (pathname.startsWith('/list/')) return 'List';
  if (pathname.startsWith('/tag/')) return 'Tag';
  if (pathname.startsWith('/filter/')) return 'Filter';
  return 'FlowTick';
}

/**
 * @param showActions Whether to render the search / notifications / profile
 * triggers. Phone (no IconRail) shows them; tablet keeps the IconRail which
 * already carries these actions, so it passes `false` to avoid duplication.
 */
export function MobileHeader({ showActions = true }: { showActions?: boolean }) {
  const { pathname } = useLocation();
  const setNavDrawerOpen = useUiStore((s) => s.setNavDrawerOpen);

  // With viewport-fit=cover the header is the topmost chrome, so it absorbs the
  // notch/status-bar inset: the total height grows by the inset while the 3rem
  // content row is preserved. The inset is 0 everywhere else, so nothing moves
  // on a non-notched device (and desktop never renders this header at all).
  return (
    <header className="flex h-[calc(3rem_+_env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-border bg-sidebar px-2 pt-[env(safe-area-inset-top)]">
      <button
        type="button"
        onClick={() => setNavDrawerOpen(true)}
        aria-label="Open navigation"
        className="flex h-10 w-10 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text"
      >
        <Menu size={20} />
      </button>

      <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-text">
        {sectionTitle(pathname)}
      </h1>

      {showActions && (
        // Each trigger component renders `<div class="relative"><button …>` — the
        // child selector bumps just those trigger buttons to a 40px touch target
        // and drops the icon-rail's bottom margin. The desktop rail is untouched.
        <div className="flex items-center gap-1 [&>div>button:first-child]:mb-0 [&>div>button:first-child]:h-10 [&>div>button:first-child]:w-10">
          <SearchRailButton />
          <NotificationsBell />
          <ProfileMenu />
        </div>
      )}
    </header>
  );
}
