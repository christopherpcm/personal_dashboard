# Responsive UI Overhaul — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]` checkboxes. Executed in phase batches on Opus, commit-per-task, gates per phase.

**Goal:** Make the FlowTick web app look and work great on phone / foldable / tablet / desktop via one shared, tier-aware layout shell.

**Architecture:** Approach A — a single responsive `AppShell` that renders the rail/sidebar/nav/detail zones and takes page content as `children`; all routes (the task-views AND the 8 standalone pages) render through it. A `useBreakpoint()` matchMedia hook drives the few structural swaps CSS can't. Everything else is Tailwind `sm:`/`lg:` classes.

**Tech Stack:** React 18, Vite, Tailwind (default screens sm=640/lg=1024), Zustand (`uiStore`), react-router-dom, TanStack Query.

## Global Constraints
- Tiers: **phone `<640`**, **tablet `640–1023`**, **desktop `≥1024`**. Use Tailwind `sm:` (640) and `lg:` (1024); `useBreakpoint` only for structural swaps.
- Layout/responsiveness ONLY — do not restyle (keep colors/typography/components). 
- Keep `%`-based heights; use `100dvh` only for fixed full-height overlays; respect `env(safe-area-inset-*)` on the bottom bar + sheets.
- `can()`/permission gating is UX-only; don't change data flow or hooks — only presentation containers.
- Check `pnpm typecheck` / `pnpm lint` / `pnpm build` EXIT CODES (never grep "Done"). No new heavy deps (build sheets/drawers with Tailwind + existing primitives; a headless lib is NOT approved).
- Verification caveat: the app sits behind Cognito login the agent can't pass — agent verifies typecheck/lint/build + login-screen/component render + resize at 375/800/1280; the user does the authenticated visual pass.

---

## Phase 1 — Breakpoint hook + shared AppShell + migrate pages

### Task 1.1: `useBreakpoint` hook
**Files:**
- Create: `apps/web/src/lib/useBreakpoint.ts`
- Test: `apps/web/src/lib/useBreakpoint.test.ts`

**Produces:** `type Tier = 'phone'|'tablet'|'desktop'`; `useBreakpoint(): { tier: Tier; isPhone: boolean; isTablet: boolean; isDesktop: boolean }`. SSR/first-paint safe (default to `desktop` when `window` absent). Recomputes on resize via two `matchMedia` queries (`(min-width:640px)`, `(min-width:1024px)`).

- [ ] Write the failing test (mock `window.matchMedia` returning matches for given widths; assert tier boundaries: 375→phone, 800→tablet, 1280→desktop):
```ts
import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useBreakpoint } from './useBreakpoint';

function mockWidth(px: number) {
  vi.stubGlobal('matchMedia', (q: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(q)?.[1] ?? 0);
    return { matches: px >= min, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false } as MediaQueryList;
  });
}
describe('useBreakpoint', () => {
  beforeEach(() => vi.unstubAllGlobals());
  it('375 -> phone', () => { mockWidth(375); expect(renderHook(() => useBreakpoint()).result.current.tier).toBe('phone'); });
  it('800 -> tablet', () => { mockWidth(800); expect(renderHook(() => useBreakpoint()).result.current.tier).toBe('tablet'); });
  it('1280 -> desktop', () => { mockWidth(1280); expect(renderHook(() => useBreakpoint()).result.current.tier).toBe('desktop'); });
});
```
- [ ] Run `cd apps/web && pnpm exec vitest run src/lib/useBreakpoint.test.ts` — expect FAIL (module missing).
- [ ] Implement `useBreakpoint.ts`:
```ts
import { useSyncExternalStore } from 'react';

export type Tier = 'phone' | 'tablet' | 'desktop';

function currentTier(): Tier {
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

export function useBreakpoint(): { tier: Tier; isPhone: boolean; isTablet: boolean; isDesktop: boolean } {
  const tier = useSyncExternalStore(subscribe, currentTier, () => 'desktop' as Tier);
  return { tier, isPhone: tier === 'phone', isTablet: tier === 'tablet', isDesktop: tier === 'desktop' };
}
```
- [ ] Run the test — expect PASS. Then `pnpm --filter web typecheck` EXIT 0.
- [ ] Commit: `feat(web): useBreakpoint matchMedia hook (phone/tablet/desktop tiers)`

### Task 1.2: Refactor AppShell into a shared layout wrapper
**Files:**
- Modify: `apps/web/src/components/layout/AppShell.tsx`
- Create: `apps/web/src/components/layout/ResponsiveShell.tsx`
- Modify: `apps/web/src/store/uiStore.ts` (add `navDrawerOpen: boolean` + `setNavDrawerOpen`)

**Produces:** `ResponsiveShell({ children }: { children: ReactNode })` — the ONE layout frame used everywhere. Zones by tier (via `useBreakpoint` + Tailwind):
- desktop: `IconRail` + (`!sidebarCollapsed && Sidebar`) + `<main class="min-w-0 flex-1">{children}</main>` + (`selectedTaskId && DetailPanel`) — i.e. today's behavior.
- tablet: `IconRail` + main(children); `Sidebar` rendered as a drawer overlay (Phase 2 wires the drawer chrome; here just don't reserve width — `hidden` in-flow, shown via drawer state); Detail as overlay (position-absolute right, over content) instead of in-flow width.
- phone: no rail; `MobileHeader` (Phase 2 stub: a simple top bar with a hamburger toggling `navDrawerOpen`) + main(children) + `BottomTabBar` (Phase 2). For Phase 1, render a minimal placeholder header/bottom-bar so the layout is correct; Phase 2 fills them in.

Keep `OfflineBanner` + `ToastHost` in the frame. `AppShell({ viewKind })` becomes a thin wrapper: it computes the `view` (unchanged logic, lines 24-34) and renders `<ResponsiveShell><MainView view={view} /></ResponsiveShell>`. `DetailPanel`/`selectedTaskId` handling moves INTO `ResponsiveShell` (so every page gets it).

- [ ] Add `navDrawerOpen`/`setNavDrawerOpen` to `uiStore.ts` (mirror the existing `sidebarCollapsed` slice).
- [ ] Create `ResponsiveShell.tsx` with the three-tier frame (desktop = current AppShell body; tablet/phone use `useBreakpoint`; Phase-1 placeholder MobileHeader/BottomTabBar = simple bars, real ones in Phase 2). Detail zone: desktop in-flow `{selectedTaskId && <DetailPanel/>}`; tablet/phone render nothing here (Phase 3 makes small-screen detail a route).
- [ ] Rewrite `AppShell.tsx` to delegate to `ResponsiveShell` as above.
- [ ] `pnpm --filter web typecheck` EXIT 0; `pnpm --filter web build` OK.
- [ ] Commit: `feat(web): shared ResponsiveShell; AppShell delegates to it`

### Task 1.3: Migrate the 8 standalone pages onto ResponsiveShell
**Files (modify — remove each page's own IconRail/Sidebar assembly, wrap content in `<ResponsiveShell>`):**
`features/mywork/MyWorkPage.tsx`, `features/calendar/CalendarPage.tsx`, `features/projects/components/ProjectsOverviewPage.tsx`, `features/projects/components/ProjectPage.tsx`, `features/habits/HabitsPage.tsx`, `features/focus/FocusPage.tsx`, `features/stats/StatsPage.tsx`, `features/settings/SettingsPage.tsx`.

- [ ] For EACH page: read it, remove its `IconRail`/inline shell wrapper, and return `<ResponsiveShell>{pageBody}</ResponsiveShell>` where `pageBody` is the page's existing main content. Keep all page logic/data hooks intact. (These pages don't use the task-view Sidebar's list tree the same way — preserve any page-specific sub-nav as page content, e.g. the ProjectsSidebar stays part of the Projects page body.)
- [ ] After each page, `pnpm --filter web typecheck` EXIT 0.
- [ ] After all 8: `pnpm --filter web build` OK; grep confirms no page imports `IconRail` directly anymore (only `ResponsiveShell` does).
- [ ] Commit: `feat(web): migrate all pages onto ResponsiveShell (kill shell duplication)`

**Phase 1 gate:** `pnpm typecheck && pnpm lint && pnpm build` all EXIT 0. Desktop layout visually unchanged (verify login screen + build; user confirms authed desktop unchanged).

---

## Phase 2 — Mobile navigation

### Task 2.1: BottomTabBar (phone)
**Files:** Create `apps/web/src/components/nav/BottomTabBar.tsx`; used by `ResponsiveShell` (phone tier).
**Produces:** fixed bottom bar, 5 items (Today `/today`, Calendar `/calendar`, Projects `/projects`, My Work `/mywork`, More). Active state from `useLocation`. "More" opens a bottom sheet (Task 2.3 `Sheet`) linking Habits/Focus/Stats/Settings. Safe-area: `pb-[env(safe-area-inset-bottom)]`. Icons from the same set IconRail uses (`lucide-react`).
- [ ] Implement BottomTabBar; wire into ResponsiveShell phone tier (replaces the Phase-1 placeholder).
- [ ] `pnpm --filter web typecheck` + `build` EXIT 0.
- [ ] Commit: `feat(web): mobile bottom tab bar`

### Task 2.2: MobileHeader + NavDrawer
**Files:** Create `apps/web/src/components/nav/MobileHeader.tsx`, `apps/web/src/components/nav/NavDrawer.tsx`; ResponsiveShell (phone+tablet).
**Produces:** `MobileHeader` — top bar with hamburger (toggles `navDrawerOpen`), section title, and the search/notifications/profile actions (reuse the existing `SearchRailButton`/`NotificationsBell`/`ProfileMenu` trigger components). `NavDrawer` — slide-in overlay (left, `translate-x` transition, scrim `bg-black/40`, `role="dialog"`, Esc + scrim-tap close, focus-trap via existing `useFocusTrap`) that renders the existing `Sidebar` tree content. Reads `navDrawerOpen` from `uiStore`.
- [ ] Implement both; wire into ResponsiveShell (phone: header always; tablet: header hamburger toggles the same drawer; the tablet Sidebar-as-drawer from 1.2 uses NavDrawer).
- [ ] `pnpm --filter web typecheck` + `build` EXIT 0.
- [ ] Commit: `feat(web): mobile header + nav drawer`

### Task 2.3: Reusable `Sheet` primitive
**Files:** Create `apps/web/src/components/ui/Sheet.tsx`.
**Produces:** `Sheet({ open, onClose, children, side='bottom' })` — fixed overlay + scrim, rounded top, `max-h-[90dvh]` scrollable, safe-area padding, focus-trap + Esc/scrim close. Used by BottomTabBar "More", and Phase 5 overlays.
- [ ] Implement Sheet; refactor BottomTabBar "More" to use it.
- [ ] typecheck + build EXIT 0.
- [ ] Commit: `feat(web): bottom-sheet primitive`

**Phase 2 gate:** typecheck/lint/build EXIT 0; resize check at 375/800 shows bottom bar (phone) / header+drawer (phone+tablet) on the login-adjacent reachable shell; user confirms authed.

---

## Phase 3 — Detail as full-screen route on small screens

### Task 3.1: Small-screen task detail route
**Files:** Modify `apps/web/src/components/detail/DetailPanel.tsx` + `apps/web/src/components/layout/ResponsiveShell.tsx`; add a route in `App.tsx`; check `features/tasklinks/TaskLinkRedirect.tsx`.
**Approach:** `ResponsiveShell` already only renders `DetailPanel` in-flow on desktop. For tablet/phone, when `selectedTaskId` is set, `navigate` to a full-screen detail. Reuse the existing detail components inside a full-screen container (`fixed inset-0 z-40 bg-canvas overflow-y-auto` + a back button that clears `selectedTaskId`/goes back). Wire the same for project tasks (`BoardTaskPanel`) opened from a project on small screens.
- [ ] In `ResponsiveShell`, when `!isDesktop && selectedTaskId`, render `DetailPanel` inside a full-screen overlay container (with a top back bar) instead of the side column; on desktop keep the side panel. Ensure setting `selectedTaskId` on small screens shows this full-screen view (no separate route needed if driven by store; if a route is cleaner for back-button semantics, add `/detail` gated the same way — pick the store-overlay approach to avoid new routing).
- [ ] Project task panel (`BoardTaskPanel`) opened on small screens uses the same full-screen container.
- [ ] typecheck + build EXIT 0.
- [ ] Commit: `feat(web): full-screen task detail on phone/tablet`

**Phase 3 gate:** typecheck/lint/build EXIT 0; user confirms opening a task on a phone width is full-screen with working back, and still a side panel on desktop.

---

## Phase 4 — Heavy views

### Task 4.1: Kanban one-column switcher (phone)
**Files:** Modify `features/projects/components/Board.tsx`, `features/projects/components/KanbanView.tsx`.
- [ ] Desktop/tablet: keep the side-by-side columns (`overflow-x-auto`). Phone (`useBreakpoint().isPhone`): render a segmented status switcher (the STATUS_ORDER labels) + only the selected status column, full-width. Keep drag/drop where it already works on desktop; on phone the switcher replaces horizontal scanning. Fix `KanbanView.tsx` container to `overflow-x-auto` too (audit noted it clips).
- [ ] typecheck + build EXIT 0. Commit: `feat(web): phone-friendly kanban (status switcher)`

### Task 4.2: Calendar mobile view + Unscheduled tray as sheet
**Files:** Modify `features/views/CalendarView.tsx`.
- [ ] Phone: default FullCalendar `initialView` to `listWeek` (agenda) — keep a control to switch to month/day. The Unscheduled tray (`w-56` side column) becomes a toggle button that opens the tray in the `Sheet` primitive on phone/tablet; stays the side column on desktop.
- [ ] typecheck + build EXIT 0. Commit: `feat(web): mobile calendar (agenda default + tray sheet)`

### Task 4.3: Gantt + tables + matrices tuning
**Files:** Modify `features/views/gantt/GanttChart.tsx`, `features/projects/components/Backlog.tsx`, stats matrix components (`min-w-[420px]`).
- [ ] Gantt: on phone reduce `LABEL_W` (e.g. 120) and ensure the scroll container is height-bounded; keep horizontal scroll. Backlog rows: wrap/hide secondary meta (points/assignee/dates) on phone via `hidden sm:flex`, keep title+status. Stats matrices: wrap each in a bounded `overflow-x-auto` rounded container so they never widen the page.
- [ ] typecheck + build EXIT 0. Commit: `feat(web): responsive gantt/backlog/stats tables`

**Phase 4 gate:** typecheck/lint/build EXIT 0; user confirms board/calendar/gantt usable at phone width.

---

## Phase 5 — Overlays as sheets + polish

### Task 5.1: Popovers → bottom sheets on phone
**Files:** Modify `features/palette/CommandPalette.tsx` (`w-[640px]`), `features/notifications/NotificationsBell.tsx` (`w-[360px]`), `features/profile/ProfileMenu.tsx` (`w-72`).
- [ ] On phone, render each inside the `Sheet` primitive (full-width bottom sheet); desktop keeps the current popover. Use `useBreakpoint`.
- [ ] typecheck + build EXIT 0. Commit: `feat(web): command palette / notifications / profile as mobile sheets`

### Task 5.2: Cross-tier polish + verification pass
**Files:** any spots surfaced by the width sweep (touch targets ≥40px on phone, no horizontal body scroll, safe-area on sheets/bar).
- [ ] Sweep at 375 / 800 / 1280 on every reachable surface (login, and via the dev stack the agent starts): no body horizontal scroll, bottom bar/header/drawer correct per tier, no console errors (read_console_messages).
- [ ] Full gates: `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all EXIT 0.
- [ ] Update `RESUME.md` with the responsive overhaul summary + the "authed visual pass pending user" note.
- [ ] Commit: `chore(web): responsive polish + resume note`

**Phase 5 gate + final:** all gates green; whole-branch review; user does the authenticated visual pass on a real phone/tablet.

---

## Self-review notes
- Spec coverage: shell+tiers (1.2), migrate 8 pages (1.3), useBreakpoint (1.1), bottom bar+header+drawer (2.1–2.2), sheets (2.3/5.1), detail-as-route (3.1), kanban/calendar/gantt/tables/matrices (4.1–4.3), safe-area/dvh (throughout + 5.2) — all covered.
- No unit tests beyond useBreakpoint (layout is visual; verified by build + width sweep) — deliberate and stated.
- Names consistent: `ResponsiveShell`, `useBreakpoint`, `Sheet`, `BottomTabBar`, `MobileHeader`, `NavDrawer`, `navDrawerOpen`.
- Batch mapping for fast-track: Phase 1 = one agent (1.1→1.3), Phase 2 = one agent (2.1→2.3), Phase 3 = one agent, Phase 4 = one agent (4.1→4.3), Phase 5 = one agent. Gate after each phase; final whole-branch review.
