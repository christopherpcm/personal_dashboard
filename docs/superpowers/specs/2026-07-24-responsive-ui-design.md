# Responsive UI overhaul

## Problem

The FlowTick web app is desktop-only. The layout is a four-zone horizontal
flex shell (IconRail 56px + Sidebar 280px + MainView + DetailPanel 320–460px),
and — worse — ~8 route pages (MyWork, Calendar, Projects, Project, Habits,
Focus, Stats, Settings) each **re-assemble that shell themselves** instead of
sharing one. There is no mobile navigation, no breakpoint hook, and only 5/85
components use any responsive class (dashboard card grids). On a phone the rail
+ sidebar alone consume ~336px before content; detail panels and the Gantt/
Kanban/stats views assume a wide viewport. Height is already `%`-based and the
viewport meta is present, so there are no mobile-viewport-unit gotchas to fix.

Goal: the app looks and works great on phone, foldable, tablet, and desktop.

## Approach (chosen: A — shared responsive shell)

Build ONE tier-aware `AppShell` and migrate every page to render its content
inside it, eliminating the 8× duplication. This fixes responsiveness and makes
future layout changes single-point. (Rejected: B = patch each page's own shell
in place — 8 copies that drift; C = parallel mobile component tree — doubles
surface area.)

## Breakpoint tiers

Width-driven, no device detection (a folded phone gets phone layout, unfolded
gets tablet — automatically):
- **phone**: `< 640px`
- **tablet** (incl. unfolded foldables): `640–1023px`
- **desktop**: `≥ 1024px`

A `useBreakpoint()` hook (matchMedia, SSR-safe default, updates on resize)
exposes `{ isPhone, isTablet, isDesktop, tier }`. Use it ONLY for structural
swaps CSS can't express (mount bottom-bar vs rail; render detail as route vs
panel). Everything else uses Tailwind `sm:` (640) / `lg:` (1024) classes so it
stays CSS-only and fast. Tailwind default screens are kept (sm 640 / lg 1024
align to the tiers); no custom screens needed.

## Shared AppShell — per tier

- **Desktop ≥1024** (unchanged from today): IconRail + collapsible Sidebar +
  Main + Detail side-panel.
- **Tablet 640–1023**: IconRail + Main. Sidebar becomes a slide-in **drawer**
  (overlay + scrim, toggled from the rail/header). Detail becomes a right
  **overlay** panel (over content, not squeezing it).
- **Phone <640**: no rail. A fixed **bottom tab bar** (top destinations) + a
  top **header** with a hamburger (opens the lists/projects/tags tree as a
  drawer) and context actions (search, notifications, profile). Main is
  full-width. Safe-area insets respected (`env(safe-area-inset-*)`).

All 8 standalone pages are refactored to render through this shell (their
current inline rail/sidebar assembly is removed).

## Navigation components

- **BottomTabBar** (phone only): 5 items — Today, Calendar, Projects, My Work,
  More. "More" opens a sheet linking Habits, Focus, Stats, Settings. Active
  tab reflects the current route. Fixed, safe-area-aware.
- **MobileHeader** (phone + tablet): hamburger (toggles the nav drawer), current
  section title, and the search / notifications / profile actions that live in
  the rail on desktop.
- **NavDrawer**: the existing sidebar tree (folders / lists / tags / projects)
  rendered as a slide-in overlay with a scrim; closes on nav or scrim tap.

## Detail panel → route on small screens

Reuse the existing `/task/:id` deep-link route. `useBreakpoint`: on desktop,
selecting a task opens the side Detail panel (as today); on tablet/phone it
`navigate()`s to the full-screen task route with a back control. Both project
tasks (BoardTaskPanel) and personal tasks (DetailPanel) follow this. No new
data flow — same hooks, different presentation container.

## Heavy views

- **Kanban** (Board / KanbanView): desktop keeps side-by-side columns
  (overflow-x-auto). Phone shows **one status column at a time** via a
  segmented status switcher at the top (swipe/tap to change), so cards are
  full-width and readable.
- **Calendar** (FullCalendar): phone defaults to the agenda/list (or day)
  view; month grid remains available. The Unscheduled tray (currently a fixed
  `w-56` side column) becomes a collapsible bottom sheet / toggle on
  phone/tablet.
- **Gantt** (GanttChart): intrinsically wide — keep horizontal scroll; reduce
  `LABEL_W` on phone and ensure the scroll container is height-bounded.
- **Backlog & big tables**: rows reflow — secondary meta (points, assignee,
  dates) wraps/hides behind the row on phone; primary title + status stay.
- **Stats matrices** (`min-w-[420px]`): keep horizontal scroll inside a
  bounded, rounded container so they never break the page width.

## Overlays / popovers

CommandPalette (640px), NotificationsBell (360px), ProfileMenu (288px) and
similar menus render as **full-width bottom sheets** on phone (fixed bottom,
rounded top, scrim); unchanged on desktop.

## Global / CSS

- Keep the `%`-based heights; add `100dvh` only where a fixed full-height
  overlay needs it (bottom sheets, drawers).
- Respect safe-area insets on the bottom bar and sheets.
- No Tailwind config change required beyond possibly a `safe-area` spacing
  utility.

## Out of scope (v1)

- No explicit foldable hinge/viewport-segment handling (width tiers cover
  foldables; revisit only if a real device needs it).
- No redesign of visual styling/branding — this is layout/responsiveness only;
  colors, typography, components keep their current look.
- No offline/PWA install changes.

## Testing / verification

Responsiveness is visual. Verification:
- `pnpm typecheck` / `pnpm lint` / `pnpm build` green after each phase.
- Browser checks at the three tiers (resize to ~375 / ~800 / ~1280) on every
  reachable surface. **Caveat:** the app is behind Cognito login which the
  agent cannot pass, so the authenticated visual pass (real board/calendar/
  detail on a phone width) is done by the user; the agent verifies the login
  screen, component render, no console errors, and the automated gates.
- A `useBreakpoint` unit test (matchMedia mock) for the tier boundaries.

## Build phases (for the plan)

1. `useBreakpoint` hook + shared `AppShell` (tier-aware zones) + migrate the 8
   standalone pages onto it.
2. Mobile nav: BottomTabBar + MobileHeader + NavDrawer.
3. Detail-as-route on tablet/phone (reuse `/task/:id`).
4. Heavy views: Kanban switcher, Calendar mobile view + tray sheet, Gantt/
   tables/matrices tuning.
5. Overlays → mobile sheets; final polish + cross-tier verification.
