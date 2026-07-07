# FlowTick — build checkpoint

_Last updated: 2026-07-08 — **Waves 0, 1, and 2 ALL COMPLETE and merged on `main`.**_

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
