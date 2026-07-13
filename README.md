# FlowTick

Internal productivity + project-management web app: TickTick-parity personal tasks
**plus** team projects/sprints/KPIs. One container serves the React app, the `/v1` API,
and live updates (SSE) on a single URL. Multi-tenant by workspace; AWS footprint is
exactly **Cognito + App Runner + ECR**.

**New here? Read [ONBOARDING.md](ONBOARDING.md). Working with Claude Code? It reads
[CLAUDE.md](CLAUDE.md) automatically. The full build spec is [plan.md](plan.md).**

## Features (v1 complete — 402 tests)
- **Tasks**: natural-language quick-add ("pay rent tomorrow 9am !high #finance"),
  subtasks/checklists, priorities, recurrence, reminders, undo toasts, keyboard triage
  (j/k/e/1-4/t/w, `?` = cheatsheet), multi-select batch bar, templates, deep links
- **Views**: list, kanban, drag-to-schedule calendar, Gantt-lite timeline, Eisenhower
  matrix + a full-page Calendar and **My Work** (everything assigned to you)
- **Projects**: boards with per-column add, backlog, sprints, assignments, comments with
  @mentions, sprint calendar/timeline/dashboard tabs, projects overview page
- **Insights**: personal stats + project KPIs (burndown, velocity, CFD, cycle time)
- **Habits & Focus**: streaks/heatmap, Pomodoro + stopwatch with per-task time tracking
- **Platform**: workspaces with roles + email invites, notifications bell, Web Push,
  global search + Ctrl/⌘K palette, CSV/JSON export/import, iCal subscriptions,
  light/dark themes, opt-in auto-scheduling, credential-gated Google/Outlook 2-way sync

## Quick start (no Docker required)
```
pnpm install
pnpm dev        # embedded Postgres + API + web
```
Open **http://localhost:8787** — sign in with any email (dev mode).
Windows PATH trouble? Double-click **run.cmd** instead.

## Development
```
pnpm test | typecheck | lint | build     # the quality gates (keep them green)
pnpm seed                                # demo data
```
Monorepo: `apps/web`, `apps/api`, `packages/shared`, `packages/db`, `deploy/`.
Conventions and architecture: see [CLAUDE.md](CLAUDE.md).

## Deploy
One script → AWS App Runner: see [deploy/README.md](deploy/README.md).
Prereqs: Docker, AWS CLI, Cognito pool IDs, hosted Postgres URL.
