# FlowTick — build checkpoint

_Last updated: 2026-07-10 — Waves 0–2 complete on `main` + app-frame/member fixes.
**Wave 3 IN FLIGHT** (4 Opus agents, worktrees): `wave3/list-ux` (../Todo-app-wt-listux —
undo toast, keyboard triage, multi-select batch bar), `wave3/data-features`
(../Todo-app-wt-datafeat — My Work view, /task/:id deep links, time-spent + duration,
task templates), `wave3/calendar-sync` (../Todo-app-wt-calsync — credential-gated
Google/Outlook two-way sync, busy overlay), `wave3/autoschedule` (../Todo-app-wt-autosched —
opt-in auto-scheduling, default OFF, Settings toggle). Schema pre-work for all four is
already on main (migration 0002: task_templates, calendar_accounts, tasks.duration_minutes/
auto_scheduled). Merge order suggestion: list-ux → data-features → calendar-sync →
autoschedule; expected conflict spots: SettingsPage (2 sections), CalendarView/CalendarPage,
app.ts/index.ts/indexes, lockfile. On interruption: WIP-commit each worktree and relaunch
finisher agents per branch (proven recipe)._

## Verified state of `main`
- **334 tests green** (shared 131, db 24, api 179), typecheck/lint clean, web + api builds pass.
- Smoke-tested end-to-end on http://localhost:8787 (`pnpm dev`; local API port 8787 —
  8080 is Windows-reserved on this machine; prod container uses 8080 via env).
- Feature-complete v1 per plan.md §14 Phases 0–7: tasks/quick-add/recurrence/smart lists,
  five personal views (list/kanban/calendar/timeline/matrix) + date-picker popover +
  filter builder, projects/sprints/board/backlog + sprint calendar/timeline/dashboard tabs,
  comments/@mentions, habits/streaks/heatmap, focus/Pomodoro, KPI dashboards + rollup cron,
  notifications bell + reminders dispatcher + Web Push (VAPID-gated), global search + ⌘K,
  CSV/JSON export/import, iCal subscriptions, Settings (accent/density/PIN), SSE everywhere.
- Worktrees/branches all cleaned up; single `main`. Repo is LOCAL-ONLY (no remote) —
  the user pushes to their own GitHub with their own credentials; never push for them.

## Only remaining work: Phase 8 — AWS deploy (task #10)
Blocked on user supplying: **Docker Desktop install, AWS credentials, Cognito pool IDs**
(user pool id, client id, region). Then:
1. `cp deploy/.env.prod.example deploy/.env.prod` and fill (DATABASE_URL from Neon/Supabase/RDS,
   Cognito IDs, `npx web-push generate-vapid-keys`).
2. `bash deploy/deploy.sh` (creates ECR + App Runner, min/max 1 instance, health `/healthz`).
3. Add `https://<apprunner-url>/auth/callback` to the Cognito app client; set APP_URL; rerun script.
4. Verify per plan.md Phase 1/8 gates: Cognito login over HTTPS, SSE resume across the ~120s
   App Runner cap, isolation tests in CI.

Known minor notes for future work: dev-login overwrites display_name with email (dev-only);
`pnpm --filter web lint` has 2 pre-existing unused-import warnings (root lint gate is green);
range view expects full ISO datetimes.
