import type { ReactNode } from 'react';

import { useAuth } from '../../auth/AuthContext';
import { ToastHost } from '../../features/listux/ToastHost';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { useUiStore } from '../../store/uiStore';
import { DetailPanel } from '../detail/DetailPanel';
import { BottomTabBar } from '../nav/BottomTabBar';
import { MobileHeader } from '../nav/MobileHeader';
import { NavDrawer } from '../nav/NavDrawer';
import { OfflineBanner } from '../OfflineBanner';
import { IconRail } from '../rail/IconRail';
import { Sidebar } from '../sidebar/Sidebar';
import { FullScreenDetail } from './FullScreenDetail';

interface ResponsiveShellProps {
  children: ReactNode;
  /**
   * Zone-2 nav. Omit for the standard collapsible `<Sidebar/>`; pass a custom
   * node (e.g. a page's own `ProjectsSidebar` / habit list) or `null` for none.
   */
  sidebar?: ReactNode;
  /**
   * Desktop zone-4 detail. Omit for the shared `selectedTaskId && <DetailPanel/>`;
   * pass `null` for pages that never show it (or manage their own panel).
   */
  detail?: ReactNode;
}

/**
 * The ONE tier-aware layout frame (plan Phase 1, Approach A). Desktop (≥1024)
 * reproduces the historical four-zone AppShell body byte-for-byte
 * (rail | sidebar | main | detail-when-selected); tablet/phone restructure the
 * chrome only — no restyle. Phone/tablet use the real mobile nav (BottomTabBar /
 * MobileHeader / NavDrawer, Phase 2) and show the task detail full-screen via
 * {@link FullScreenDetail} (Phase 3 — store-driven overlay, not a route).
 *
 * `useBreakpoint` returns `desktop` for SSR/first-paint, so the SPA's first
 * client render immediately resolves the real tier (no flash, no hydration —
 * there is no server render).
 */
export function ResponsiveShell({ children, sidebar, detail }: ResponsiveShellProps) {
  const { offline } = useAuth();
  const { tier } = useBreakpoint();
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);
  const selectTask = useUiStore((s) => s.selectTask);

  // Default slots reproduce the canonical task-view / My Work / Calendar shell.
  // `undefined` (prop omitted) → default; an explicit node or `null` overrides.
  const sidebarSlot = sidebar === undefined ? !sidebarCollapsed && <Sidebar /> : sidebar;
  const detailSlot = detail === undefined ? (selectedTaskId ? <DetailPanel /> : null) : detail;

  // Phone/tablet (Task 3.1): the same detail content, full-screen with a back
  // control. Store-driven overlay — no new route.
  const smallScreenDetailSlot =
    detail === undefined ? (selectedTaskId ? <DetailPanel fullScreen /> : null) : detail;
  const smallScreenDetail = smallScreenDetailSlot ? (
    <FullScreenDetail onBack={() => selectTask(null)}>{smallScreenDetailSlot}</FullScreenDetail>
  ) : null;

  if (tier === 'phone') {
    return (
      <div className="flex h-full flex-col">
        {offline && <OfflineBanner />}
        <MobileHeader />
        <div className="relative flex min-h-0 flex-1">{children}</div>
        <BottomTabBar />
        <NavDrawer />
        {smallScreenDetail}
        <ToastHost />
      </div>
    );
  }

  if (tier === 'tablet') {
    return (
      <div className="flex h-full flex-col">
        {offline && <OfflineBanner />}
        {/* Header carries the drawer toggle; IconRail keeps the actions, so the
            header hides its own action triggers to avoid duplication. */}
        <MobileHeader showActions={false} />
        <div className="relative flex min-h-0 flex-1">
          <IconRail />
          {/* Sidebar is not reserved in-flow — it opens as the NavDrawer overlay. */}
          {children}
        </div>
        <NavDrawer />
        {smallScreenDetail}
        <ToastHost />
      </div>
    );
  }

  // desktop (≥1024) — byte-for-byte the historical AppShell body.
  return (
    <div className="flex h-full flex-col">
      {offline && <OfflineBanner />}
      <div className="flex min-h-0 flex-1">
        <IconRail />
        {sidebarSlot}
        {children}
        {detailSlot}
      </div>
      <ToastHost />
    </div>
  );
}
