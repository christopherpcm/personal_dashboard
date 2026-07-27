# FlowTick — Claude Code project guide

TickTick-style productivity + team project management app. **`plan.md` is the binding build
spec** (architecture decisions marked [DECISION] — implement, don't re-litigate).
`RESUME.md` tracks build state. Baseline: **402 tests green**, typecheck/lint/build clean.

## Commands
```
pnpm dev          # local stack: embedded Postgres (:5433) + API (:8787) + Vite (:5173)
run.cmd           # same, resilient launcher (works when a stale Windows PATH breaks pnpm)
pnpm test         # all suites (shared/db/api) — embedded PG, port-randomized, no Docker
pnpm typecheck    # CHECK THE EXIT CODE — grepping output for "Done" has lied before
#                 NOTE: `pnpm test` exit codes were UNRELIABLE until 2026-07-25 —
#                 embedded-postgres teardown (apps/api, packages/db globalSetup)
#                 clobbered them, so a FAILING suite exited 0 and CI went green on
#                 red. Now wrapped by scripts/vitest-guard.mjs; keep that wrapper.
pnpm lint         # eslint (root gate)
pnpm build        # web dist + api bundle
pnpm seed         # demo data (idempotent)
bash deploy/deploy.sh   # ECR + App Runner deploy (see deploy/README.md; needs AWS creds)
```
App entry: **http://localhost:8787** (API serves the built SPA — same as prod).
Login: any email (dev mode) until Cognito env vars are set.

## Architecture (one paragraph)
pnpm monorepo: `apps/web` (React 18 + Vite + Tailwind + TanStack Query + Zustand),
`apps/api` (hono, ONE 24/7 process serving /v1 + SSE + static web), `packages/shared`
(Zod schemas, `can()` permissions, event types), `packages/db` (Drizzle + postgres.js,
migrations, scoped queries). Multi-tenant by workspace; realtime via SSE (single-use
ticket auth → `/v1/events?ticket=`, resume via `last=`, fan-out via Postgres
LISTEN/NOTIFY — designed around App Runner's ~120s response cap). Cron jobs run
in-process under Postgres advisory locks. Prod = one container on AWS App Runner;
AWS footprint is exactly **Cognito + App Runner + ECR** (runtime makes zero AWS API calls).

## Non-negotiable conventions
- **All DB access through `scopedDb`/repo layers** — never raw drizzle outside `packages/db`
  (ESLint enforces). Every tenant query injects `workspace_id`; personal entities also
  inject `owner_user_id`.
- **Visibility model** (`packages/db/src/tasks/visibility.ts`): personal-list tasks are
  owner-only; project tasks are project-member-only; the date-scoped personal views
  (today/next7/range + their sidebar counts) additionally require `assignee_id = me`
  for project tasks. Backend is the source of truth; frontend `can()` gating is UX only.
- **Tags are personal** (owner-scoped) — never surface tag editing on project/shared UI.
  The SHARED, project-scoped grouping is **`project_labels`** (Jira-Epic style, ONE per
  task via `tasks.projectLabelId`, ON DELETE SET NULL). Board/backlog "board per label"
  is a filter switcher over the one board. Manage = `project.labels.manage` (lead +
  global_admin); assigning a label to a task only needs `canEditTask`. Don't conflate
  the two concepts.
- **Subtasks ARE tasks** — a `tasks` row with `parentTaskId` (single level only; the
  old `subtasks`/`checklistItems` tables are gone). `assertValidParent` enforces
  single-level + the same-home invariant. Children are excluded from top-level lists
  and counts, except date-scoped views where a dated child shows standalone.
- Every mutation publishes an SSE event (`publishEvent`) with ids-only payloads.
- Errors use the envelope `{error:{code,message}}` on every non-2xx.
- Zod-validate every payload; check `can(role, action, resource)` server-side.
- Drag-ordering uses `sort_order` float midpoints (column is never named `order`).
- No `ws` package, no AWS SDKs at runtime, no new heavy deps without reason.
  **Exception:** the email-notifications feature uses `@aws-sdk/client-sesv2` at
  runtime to send transactional/notification email via Amazon SES — a deliberate,
  documented carve-out from the "no AWS SDKs at runtime" rule (env-gated: no
  `SES_REGION`/`EMAIL_FROM` → email is a silent no-op). No other AWS runtime calls.
  **Also approved (same carve-out):** `@aws-sdk/client-secrets-manager` in
  `packages/db` sources the DB password at runtime from Secrets Manager so
  RDS-managed secret rotation survives without a redeploy (env-gated on
  `DB_SECRET_ARN`; unset → static password from `DATABASE_URL`, unchanged).
- Migrations: `drizzle-kit generate` in `packages/db`, applied at boot under an advisory
  lock. Keep them strictly additive.

## Shared-file seams (merge hotspots — keep edits additive: one import + one line)
`apps/api/src/app.ts` (route mounts), `apps/api/src/index.ts` (job starts),
`packages/{shared,db}/src/index.ts` (re-exports), `apps/web/src/App.tsx` (routes),
`SettingsPage.tsx` (sections), `IconRail.tsx` / `Sidebar.tsx`, `CalendarView.tsx`.
When two branches add the same struct field, git can auto-merge BOTH copies silently —
always verify `pnpm typecheck`'s exit code after merges.

## Verification pattern (used by every agent so far)
Boot an ISOLATED stack for testing: embedded Postgres via `packages/db/src/testing`
(random port) + API with random `PORT` and `WEB_DIST_DIR=apps/web/dist`; drive headless
Chromium over CDP. **Never kill a dev stack already running on 8787/5433 — it may be a
human's live session.** Stop everything you start.

## Env-gated dormant features (built + tested, activate by setting env)
- **Cognito auth**: set `COGNITO_USER_POOL_ID/CLIENT_ID/REGION` → dev-login disappears,
  ID-token verification takes over. Production boot HARD-FAILS without these.
- **Web Push**: `VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`).
- **Google/Outlook calendar sync**: `GOOGLE_CLIENT_ID/SECRET`, `MS_CLIENT_ID/SECRET`
  (+`MS_TENANT`); redirect URI `${APP_URL}/v1/calendar-sync/callback/{provider}`.
  Settings shows setup hints while unconfigured.
- **Auto-scheduling** is user-opt-in at runtime (Settings toggle, default OFF; API 403s
  while off).

## Windows quirks (this project was built on Windows 11)
- **Port 8080 is in Windows' excluded range** → local API defaults to **8787**
  (prod container uses 8080 via explicit PORT env). Don't "fix" this back.
- Stale `\.embedded-postgres\dev\postmaster.pid` after unclean shutdown is auto-cleared
  by `dev-db`; seed retries while PG finishes crash recovery.
- If `pnpm` is "not recognized" in a terminal, the login session predates the PATH
  entry — use `run.cmd` or open a fresh terminal after re-login.

## Deploy (Phase 8 — in progress, moved off App Runner)
App Runner stopped accepting new customers 2026-04-30; the deploy path is now
**ECS Express Mode** (Fargate + auto ALB/ACM cert, no separate VPC connector —
tasks sit directly in VPC subnets). `deploy/README.md` has the full walkthrough.
Prereqs: Docker Desktop, AWS CLI creds, jq, two IAM roles (`flowtick-ecs-execution-role`,
`flowtick-ecs-infra-role` — see README), Cognito pool IDs, a hosted Postgres
`DATABASE_URL` (RDS `db.t4g.micro` for AWS-only, or Neon/Supabase for zero extra AWS
spend — LISTEN/NOTIFY needs a direct, non-transaction-pooled connection). Service is
min/max 1 task; multi-instance is already safe (LISTEN/NOTIFY + advisory locks) if
scaled later. Cost is higher than the old App Runner plan (~$15/mo) because Express
Mode always provisions an ALB (~$16-18/mo floor) — see deploy/README.md for the
current estimate.

## Working style that has worked here
Parallel Claude agents in git worktrees with strict file-ownership per agent; pre-install
shared deps and pre-generate shared migrations on main BEFORE branching; merge one branch
at a time; gates after every merge; live browser verification before declaring done;
update `RESUME.md` at milestones so any interruption is resumable.
