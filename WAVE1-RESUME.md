# Wave 1 — paused state & resume notes (2026-07-07)

Wave 1 was paused mid-build by user request. All work-in-progress is committed on three
branches, each checked out in a sibling worktree. `main` is untouched and fully green
(Wave 0: 98 tests, verified end-to-end on http://localhost:8787).

## Branch state

### `wave1/tasks` — worktree `../Todo-app-wt-tasks` (Phase 2: core tasks)
- Commit `0696644`: backend WIP — task/list/tag/filter Zod schemas, recurrence helpers
  (rrule), query layer (`packages/db/src/tasks/`), API routes (tasks/lists/organize),
  test files written. **Typechecks; integration tests were about to run when stopped.**
- **Remaining:** run/fix integration tests; sidebar-counts endpoint check; entire frontend —
  ApiDataSource swap, chrono-node quick-add, editable DetailPanel, views wiring
  (Today/Next7/Inbox/list/tag/completed/trash), sidebar list/tag/filter sections,
  drag-to-reorder, SSE invalidation.

### `wave1/projects` — worktree `../Todo-app-wt-projects` (Phase 4: projects/sprints)
- Commit `6e51104`: **backend COMPLETE — 72 API tests passing** (projects, members,
  sprints w/ one-active constraint, board + move, backlog, comments, @mentions →
  notifications, activity, timeline data, dependencies).
- **Remaining:** entire frontend — SidebarProjects section, project page (Board with
  dnd-kit, Backlog), BoardTaskPanel with comments/@mention autocomplete, sprint
  management UI, SSE invalidation.

### `wave1/habits` — worktree `../Todo-app-wt-habits` (Phase 5: habits/focus)
- Commits `e0e8dd0` (backend: habits/focus endpoints, check-ins, streak + focus stats,
  owner-scoped, tests) + `ee521f4` (frontend scaffolding started: heatmap component,
  api module, types).
- **Remaining:** habits page (list, create/edit dialog, check-ins, streaks, yearly
  heatmap, archive), focus page (Pomodoro timer + stopwatch, task/habit linking,
  stats + sparkline), IconRail wiring, SSE invalidation.

## How to resume
Relaunch one agent per branch, pointed at its existing worktree, with instructions to
read this file + `git log` + the original scope in the task list (#4/#5/#6), finish the
remaining items, and get `pnpm -r typecheck` / `pnpm lint` / `pnpm -r test` green before
committing. Then merge branches into main one at a time (regenerate pnpm-lock.yaml on
conflicts: take either side, run `pnpm install`, commit) and re-run the full suite.

## Parked after Wave 1 (explicit user go required)
- Wave 2A views (calendar/kanban/timeline/matrix — depends on wave1/tasks frontend),
  2B KPI dashboards, 2C notifications/search/export/polish (tasks #7–9).
- AWS deploy (task #10): needs Docker Desktop, AWS credentials, Cognito pool IDs.
