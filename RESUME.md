# FlowTick — live build checkpoint (keep current; updated at every milestone)

_Last updated: 2026-07-07 — **PAUSED by user near usage limit.** All agent work committed. Exact positions:_

- **wave2/views** (5 feature commits, ~95% done): ALL scope built & committed (range API, data layer,
  4 personal views + switcher, date-picker + filter builder, sprint calendar/timeline tabs).
  Stopped MID-VERIFICATION: it was fixing its own verify script (app was correct, its assertion wrong).
  Resume = run gates (typecheck/lint/test/build), finish live verification, done.
- **wave2/kpis** (wip commit fe835c6, ~85% done): stats backend complete (personalStats/projectKpis/
  rollups/scheduler/routes + api & db tests) AND frontend feature dir written (StatsPage,
  ProjectDashboard, matrices, viz). Stopped just after seeding, about to boot API :8899 / web :5273
  for live dashboard verification. Resume = wire-check App.tsx/Sidebar/ProjectPage mounts, run gates, verify live.
- **wave2/notify** (wip commit 33b843b, ~85% done): backend complete with 7 test files (notifications/
  push/reminders/search/export-import/calendar-subs + migration 0001_graceful_forge) and most frontend
  (bell, ReminderRows, palette, settings incl. PrefsAndLockGate/SettingsPage, sw.js, focusTrap).
  Stopped while finishing SettingsPage wiring. Resume = finish Settings/main.tsx/IconRail/DetailPanel
  mounts, run gates, verify live.

## Merged & verified on `main`
- **Waves 0 + 1 complete** at `cae1a84` (+ wave-2 dep pre-install): 274 tests green,
  typecheck/lint/build clean, smoke-tested. App runs with `pnpm dev` →
  http://localhost:8787 (local API port is 8787; 8080 is Windows-reserved on this machine).
- Working: tasks/quick-add/recurrence/smart lists, projects/sprints/kanban/comments,
  habits/streaks/heatmap, focus/Pomodoro, SSE live updates, isolation + privacy test gates.

## Wave 2 — in flight (3 Opus agents, isolated worktrees)
| Branch | Worktree | Scope | Notes |
|---|---|---|---|
| `wave2/views` | `../Todo-app-wt-views` | Phase 3: calendar/kanban/timeline/Eisenhower + sprint calendar/timeline tabs + date-picker popover + view menu + full filter builder + tasks range query | |
| `wave2/kpis` | `../Todo-app-wt-kpis` | Phase 6: stats engine in packages/db/src/stats, rollup cron (advisory-locked), /v1/stats/personal + /v1/projects/:id/kpis, personal /stats page + project Dashboard tab + matrices | backend done, frontend started |
| `wave2/notify` | `../Todo-app-wt-notify` | Phase 7: notifications read API + bell, reminders CRUD + every-minute dispatcher, Web Push (VAPID), search + ⌘K palette, export/import, iCal subs, Settings (accent/density/PIN), collab authorName fix, one additive migration | backend phase |

## How to resume after ANY interruption (proven in Wave 1)
1. In each worktree: `git add -A && git commit -m "wip: checkpoint"` to capture loose files.
2. Launch ONE fresh agent per unfinished branch (model **opus** — standing user rule), prompt it to:
   read `plan.md` + this file + `git log` of its branch, inspect inherited WIP, finish the
   remaining scope above, gates green (`pnpm -r typecheck`, `pnpm lint`, `pnpm -r test`,
   `pnpm --filter web build`), conventional commits, never push.
3. Merge finished branches into main one at a time. Expected conflict spots (all additive):
   `apps/api/src/app.ts`, `apps/api/src/index.ts`, `packages/{shared,db}/src/index.ts`,
   `apps/web/src/App.tsx`, `ProjectPage/ProjectHeader`, `DetailPanel.tsx`, `IconRail.tsx`,
   `pnpm-lock.yaml` (take either side then `pnpm install` to regenerate).
4. Re-run full gates on main, boot `pnpm dev`, smoke test, update this file.

## After Wave 2
Only task #10 remains: AWS deploy — blocked on user supplying Docker Desktop,
AWS credentials, Cognito pool IDs. `deploy/deploy.sh` + `deploy/README.md` are ready.
Repo is LOCAL-ONLY: user pushes to their own GitHub with their own credentials; never push.
