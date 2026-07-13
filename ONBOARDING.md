# FlowTick — new developer onboarding

Welcome. This gets you from clone to productive (and to deploy) in ~15 minutes.

## 1. What you're looking at
A TickTick-style productivity app + team project management (boards, sprints, KPIs),
built as a pnpm monorepo and shipped as ONE container that serves the React frontend,
the `/v1` hono API, and SSE live updates on a single URL.

- **`plan.md`** — the binding spec. Architecture decisions are marked **[DECISION]**;
  implement them, don't re-litigate. Read §0 (rules), §4 (data model), §5 (isolation).
- **`CLAUDE.md`** — conventions + commands; your Claude Code reads it automatically.
- **`RESUME.md`** — current build state and what remains.

## 2. Run it (Windows-friendly, no Docker needed)
```
pnpm install
pnpm dev
```
→ **http://localhost:8787** (API serves the built SPA, exactly like prod).
Sign in with ANY email — that's dev-mode auth (HS256), active until Cognito env vars
are set. First boot downloads embedded Postgres binaries; data persists in
`.embedded-postgres/dev`.

Quirks you WILL hit on Windows:
- Local API port is **8787** (8080 sits in Windows' excluded port range; prod uses 8080).
- If a terminal says `pnpm` isn't recognized, your login session has a stale PATH —
  use `run.cmd` or re-login.

## 3. The mental model (5 concepts)
1. **Workspace = tenant.** Every request carries `X-Workspace-Id`; membership is checked
   server-side; every query is workspace-scoped. Cross-tenant = 403 + zero rows (CI-tested).
2. **Personal vs project data.** Lists/tags/habits/filters are OWNER-PRIVATE (even from
   admins). Tasks live in a personal list XOR a project; project tasks are visible to
   project members. Personal date views (Today/Next 7/Calendar) show project tasks only
   when assigned to you.
3. **Roles per workspace**: member / project_admin / global_admin (`packages/shared/permissions.ts`
   `can()` — backend is the source of truth).
4. **Realtime = SSE, not WebSockets** (App Runner caps responses at ~120s): single-use
   ticket auth, auto-resume with `last=`, cross-instance fan-out via Postgres LISTEN/NOTIFY.
5. **Jobs run in-process** (node-cron) under Postgres advisory locks — safe across
   restarts/instances.

## 4. Quality gates (all must stay green)
```
pnpm typecheck   # verify the EXIT CODE (0), not the output text
pnpm lint
pnpm test        # 402 tests: shared 131 / db 32 / api 239
pnpm --filter web build
```
Tests run on ephemeral embedded Postgres (port-randomized) — parallel-safe, no Docker.
Isolation/permission tests are sacred: if one goes red, you broke tenancy — stop and fix.

## 5. Where things live
```
apps/web        React (features/ per domain; data/ = TaskDataSource + hooks)
apps/api        hono routes (routes/ per domain), jobs/, calendarSync/, schedule/
packages/shared Zod schemas, permissions, event types (one file per domain)
packages/db     Drizzle schema (schema.ts), repos per domain, migrations (drizzle/),
                testing/ (embedded PG harness)
deploy/         deploy.sh (ECR+App Runner), .env.prod.example, README
```
Merge-hotspot files where edits must stay additive (one import + one line):
`apps/api/src/app.ts`, `apps/api/src/index.ts`, `packages/*/src/index.ts`,
`apps/web/src/App.tsx`, `SettingsPage.tsx`, `IconRail.tsx`, `Sidebar.tsx`.

## 6. Dormant, env-gated features (built + tested, waiting for credentials)
| Feature | Activate with |
|---|---|
| Cognito auth (replaces dev login) | `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_REGION` |
| Web Push notifications | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`) |
| Google Calendar 2-way sync | `GOOGLE_CLIENT_ID/SECRET` (redirect `${APP_URL}/v1/calendar-sync/callback/google`) |
| Outlook 2-way sync | `MS_CLIENT_ID/SECRET`, `MS_TENANT` |

`.env.example` documents everything. Auto-scheduling is a runtime user toggle
(Settings → Auto-scheduling, default OFF).

## 7. Deploying (Phase 8 — one script)
Read `deploy/README.md`. Summary: install Docker + AWS CLI → fill `deploy/.env.prod`
(hosted Postgres URL, Cognito IDs, VAPID keys) → `bash deploy/deploy.sh` → it creates the
ECR repo + App Runner service (min/max 1 instance, health `/healthz`) and prints the
HTTPS URL → add `https://<url>/auth/callback` to the Cognito app client → rerun once.
Rollback = checkout older commit, rerun the script. Hosted-Postgres note: the
LISTEN/NOTIFY listener needs a DIRECT connection (not a transaction-mode pooler).

## 8. Working with Claude Code on this repo
The house style that produced this codebase: parallel agents in git worktrees with
strict per-agent file ownership; shared deps + migrations land on main BEFORE branching;
merge one branch at a time and re-run all gates after each; verify features in a real
(headless) browser before calling them done; never kill a dev stack on 8787/5433 you
didn't start; update `RESUME.md` at milestones. After any merge, trust only
`pnpm typecheck`'s exit code — git can silently keep duplicate struct fields from both
branches.
