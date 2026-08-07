# Spec: Per-label ("subproject") progress view

## Problem
Each of the three migrated projects (SmartPond, LilyPad, E-LiTE) groups its tasks
under labels that represent real subprojects/grant workstreams (e.g. E-LiTE's
"NSF SBIR", "DOE ARPA-E"). There's currently no way to see progress *per label*
at a glance — the `LabelSwitcher` only *filters* the board/backlog to one label
at a time (see `apps/web/src/features/projects/components/LabelSwitcher.tsx`),
and the Project Dashboard's KPIs (burndown/velocity/CFD) are all keyed on
`sprintId`, not `projectLabelId` (`packages/db/src/stats/projectKpis.ts`) — so
they don't cover this at all, sprints or no sprints.

We're deliberately NOT using sprints for these projects (grant workstreams
don't fit sprint-shaped iteration tracking — see chat discussion), so this view
needs to work with zero sprints in the project.

## Goal
A small, always-visible section showing, for every label in a project: how many
tasks are done vs. total, as a quick "progress per subproject" glance — no
sprint required.

## Scope: client-side only, no backend changes
Everything needed is already fetched by existing hooks:
- `useBacklog(projectId)` → `ProjectTask[]`, each with `projectLabelId`,
  `status` (`'open'|'in_progress'|'review'|'done'|'wontdo'`), and
  `parentTaskId` (`apps/web/src/features/projects/hooks.ts`,
  `apps/web/src/features/projects/types.ts`).
- `useProjectLabels(projectId)` → `ProjectLabel[]` (id, name, color,
  sortOrder) — same hook `LabelSwitcher` already consumes.

No new API endpoint, no schema change, no migration. This is pure aggregation
of data the project page already loads.

## Computation
For each label (in `sortOrder`), plus one synthetic "Unlabeled" bucket:
- **Exclude subtasks from counts** — filter out any task where
  `parentTaskId` is set, matching the existing convention that "children are
  excluded from top-level lists and counts" (`CLAUDE.md`).
- **total** = count of top-level tasks with that `projectLabelId` (or,  for
  Unlabeled, `projectLabelId == null`), EXCLUDING `status === 'wontdo'`.
- **done** = count of those with `status === 'done'`.
- **inProgress** = count with `status === 'in_progress'` or `'review'`.
- **percent** = `total === 0 ? null : Math.round((done / total) * 100)`.
- Only render the "Unlabeled" row if it has at least one task (labels
  themselves should always render, even at 0/0, so an empty subproject isn't
  silently hidden).
- **Decision needing a sign-off, flagged rather than silently assumed:**
  `wontdo` tasks are excluded from both numerator and denominator (treated as
  "not part of the active scope") rather than counted as done. If that's
  wrong for how this team thinks about cancelled work, it's a one-line change
  (move the exclusion into `done` instead).

## UI placement
Add a new section to the **Project Dashboard tab**
(`apps/web/src/features/stats/ProjectDashboard.tsx`) — that's the natural home
for progress rollups, it's already independent of sprint state (each existing
chart there handles its own no-sprint empty state, e.g.
`<EmptyChart note="Burndown needs a selected sprint..." />`), and it doesn't
require inventing a new tab.

Suggested placement: near the top, above or alongside the existing KPI cards,
so it's the first thing visible even when the sprint-based charts below are
showing their "needs a sprint" empty states.

### Visual
One row per label:
```
[colored dot/bar] NSF SBIR                         [progress bar]  3/3  100%
[colored dot/bar] DOE ARPA-E                       [progress bar]  4/7   57%
...
[gray dot]         Unlabeled (only if nonzero)      [progress bar]  0/2    0%
```
- Progress bar fill color = the label's own `color` field (already set by the
  migration, and reused from `labelColorOf`/`LabelDot` in
  `apps/web/src/features/projects/components/ui.tsx` — reuse those helpers
  rather than re-deriving colors).
- Clicking a row applies that label as the board/backlog filter — reuse the
  existing `LabelFilter` type and `filterTasksByLabel` from `LabelSwitcher.tsx`
  and lift the selected-label state the same way `ProjectPage` already does,
  so clicking a row and using the LabelSwitcher dropdown stay in sync (one
  source of truth for "selected label", not two).
- If the project has zero labels, don't render the section at all (nothing to
  show — same "don't render an empty state that just repeats 'nothing here'"
  instinct as the rest of the dashboard).

## Out of scope (explicitly, so it doesn't creep)
- No new backend endpoint or stats query — this is a client-side `useMemo`
  over data already in hand.
- No changes to the sprint-based KPIs — they stay exactly as-is.
- No cross-project rollup (e.g. showing this on the Projects Overview page
  across SmartPond/LilyPad/E-LiTE at once) — that's a reasonable follow-up
  later, but a different page and a different aggregation (per-project totals
  rather than per-label), so keep it separate.
- No changes to `LabelSwitcher.tsx` itself beyond whatever's needed to share
  selection state with the new section.

## Acceptance check
After building, spot-check against known migration counts (from the Summer
Backlog migration) — e.g. in E-LiTE, the "NSF SBIR" label should show exactly
the done/total the migration script logged for that milestone. Also verify:
zero-sprint projects still render this section correctly (it must not depend
on any sprint being selected/existing), and a label with zero tasks still
shows as a 0/0 row rather than vanishing.
