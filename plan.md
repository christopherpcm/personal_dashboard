# plan.md — "FlowTick" Web App Build Plan (v2 — revised 2026-07-07)

> **What this file is:** a single, goal-based build spec. Feed this to Claude Code and it should be able to scaffold, build, and run the app end-to-end. Every section states the **goal**, the **acceptance criteria** (definition of done), and **concrete implementation notes**. Follow sections top-to-bottom; do not skip Phase 0.
>
> **v2 changes (why this revision exists):** the app is now **ONE container that serves the frontend + API + SSE on one HTTPS URL** (fixes the fatal HTTP-only S3 website problem); total AWS footprint reduced to **3 services (Cognito + App Runner + ECR)**; S3, CloudFront, SSM, SES, and CDK are all **removed**; SSE is redesigned around App Runner's real ~120-second request cap; the data model gained an ownership/visibility model plus the previously missing tables (invites, notifications, push subscriptions, task occurrences, task dependencies); prod migrations, cron idempotency, and a Phase-1 walking-skeleton deploy are now specified. The runtime makes **zero AWS API calls** — no IAM permissions and no AWS credentials needed in the container.

---

## 0. Read-me-first (rules for Claude Code)

- **Product:** a web-only, self-hosted, internal productivity + project-management tool. Personal task management (TickTick feature-parity) **plus** team project management (Projects, sprints, assignments, KPIs).
- **No subscriptions, no tiers.** Every feature (all "free" + all "premium" TickTick features) is available to every user. Do **not** build billing, plan-gating, upgrade prompts, or Stripe/PayPal anything.
- **Multi-tenant by Workspace.** Data isolation is mandatory and enforced server-side on every request (see §5). Never trust the client for `workspaceId` scoping. Additionally, **personal data is private per user inside a workspace** (see §4 visibility model).
- **Auth = AWS Cognito only.** A User Pool already exists; its IDs are provided via env vars. Do not build a custom login/password system. Do not store passwords. **The API accepts the Cognito ID token** (verified with `aws-jwt-verify` against the pool's public JWKS — no AWS credentials needed). The ID token carries `sub` + `email`, which we need for invite matching. This is a first-party internal app, so ID-token auth is acceptable. **[DECISION]**
- **Compute = one AWS App Runner service running ONE container that serves EVERYTHING: the built React frontend (static files + SPA fallback), the `/v1` API, and the SSE stream — all on one HTTPS URL. [DECISION]** Why: App Runner's URL is HTTPS out of the box, which Cognito redirect URIs, PKCE (`crypto.subtle`), and Web Push all *require*; and same-origin means **no CORS anywhere**. App Runner is AWS's serverless-container service — no servers, VPC, ALB, or cluster to manage; give it an image, get back a managed HTTPS URL with TLS, health checks, and autoscaling. Min 1 instance (always warm — required for SSE + cron).
  - **NOT Lambda [DECISION]:** Lambda would force API Gateway + EventBridge + an external pub/sub store (3–4 extra services), bills each open SSE stream as a full concurrent execution, and breaks "the same container runs locally." App Runner is the serverless option that still runs a plain container.
- **Real-time = Server-Sent Events (SSE), designed around App Runner's limits. [DECISION]** Two hard facts drive the design: **(1) App Runner does not support WebSockets. (2) App Runner hard-caps every HTTP response at ~120 seconds (not configurable)** — so SSE streams are *short-lived streams that resume automatically*, not infinite streams. Mechanics in §11. Cross-instance fan-out uses **Postgres LISTEN/NOTIFY** (plain Postgres — works locally and on any host) instead of in-memory-only pub/sub. Auth uses a **one-time ticket** because native `EventSource` cannot send headers. No WebSocket server, no `ws` package, anywhere.
- **Frontend hosting = none separate.** The container serves it. No S3 website bucket, no CloudFront, no CORS config, no separate deploy step beyond the image itself.
- **DB = PostgreSQL. [DECISION]** Local Postgres container now; the hosted DB choice is **deferred** behind a standard `DATABASE_URL`. Data layer is plain Postgres + Drizzle — no vendor-specific features. (LISTEN/NOTIFY is standard Postgres — supported by RDS, Aurora Postgres, Neon, Supabase, and local containers. One caveat, documented in §13: the NOTIFY listener needs a dedicated direct connection, not a transaction-mode pooled one.)
- **Attachments = stored in Postgres (`bytea`), 20 MB/file cap. [DECISION]** Behind a small `StorageAdapter` interface so swapping to S3 later is an adapter change, not a rewrite. This removes S3, presigned URLs, bucket CORS, and bucket IAM entirely, and gives perfect local/prod parity. Right-sized for an internal team tool.
- **Stats/aggregation = in-process (node-cron) inside the container. [DECISION]** Every cron job runs under a **Postgres advisory lock** (so overlapping instances during a rolling deploy — or future scale-out — never double-run), and reminder dispatch claims rows idempotently (§6.5).
- **Invites = database rows matched by email, not Cognito admin APIs. [DECISION]** Admin invites `someone@company.com` → row in `invites`; when that person first logs in, their verified `email` claim matches the invite and membership is created. Zero AWS SDK calls, zero IAM permissions needed.
- **Deploy tooling = one script, no CDK/CloudFormation. [DECISION]** `/deploy/deploy.sh` (AWS CLI): ensure ECR repo → `docker build` → push → create-or-update the App Runner service. GitHub Actions (OIDC, no stored keys) optionally runs the same steps in CI.
- **Total AWS surface: Cognito (already exists) + App Runner + ECR. Nothing else.** Do NOT provision: S3, CloudFront, SSM, SES, RDS/Aurora (deferred), API Gateway, Lambda, ALB/ECS/Fargate, VPCs, NAT, or any WebSocket infra.
- **Local dev = Docker Compose.** `pnpm dev` brings up Postgres + the API (+ Vite dev server proxying `/v1`, so local is same-origin too). The **prod image is built from the same Dockerfile** (dev stage adds tsx watch + mounted src). Auth hits the real Cognito dev pool — verify tokens, don't mock outside tests. The container needs **no AWS credentials locally or in prod**.
- **Code quality is a hard requirement:** clean, scalable, typed, tested. See §2/§3 for the exact toolchain.
- When a section says **[DECISION]**, it's already been made — implement it, don't re-litigate.
- Build in the **phase order** in §14. Each phase must pass its acceptance criteria before the next. **Phase 1 includes a thin production deploy** — the riskiest assumptions (SSE behavior on App Runner, Cognito login on the real URL) get validated in week one, not at the end.

---

## 1. Goals (what "done" means for the whole product)

**G1 — Personal productivity parity with TickTick.** A single user manages tasks, lists, tags, calendar, habits, Pomodoro focus, and productivity stats — matching TickTick's UX (three-column layout, quick-add with natural-language dates, drag-and-drop scheduling).

**G2 — Team project management.** A `Project` is a shared workspace object where tasks are assigned to members, organized into **Sprints**, viewable as **Sprint Board (Kanban)**, **Sprint Calendar**, and **Task Timeline (Gantt-lite)**.

**G3 — Roles & access control.** Three roles — **Member**, **Project Admin**, **Global Admin** — with enforced permissions (§5), plus per-user privacy of personal data.

**G4 — Multiple workspaces.** A user belongs to one or more workspaces; all data is isolated per workspace; switching workspaces re-scopes the entire app.

**G5 — KPIs & metrics.** Dashboards with genuinely useful project/task/team metrics (§9), computed in SQL.

**G6 — One container, one URL, everywhere.** The same image serves frontend + API + SSE: `docker compose up` locally, App Runner in prod. One-command local run (`pnpm dev`); one-command deploy (`pnpm deploy`).

**G7 — UI matches TickTick exactly** — dark theme, blue accent, four-zone layout (icon rail + list sidebar + main content + detail panel), per §10.

---

## 2. Tech stack [DECISION]

**Frontend**
- React 18 + TypeScript + Vite
- Routing: React Router v6
- State/data: TanStack Query (server state) + Zustand (light UI/client state). **No Redux.**
- Styling: Tailwind CSS + CSS variables for theming (tokens in §10). shadcn/ui for primitives (dialogs, popovers, menus, command palette).
- Drag & drop: `@dnd-kit/core` + `@dnd-kit/sortable` (kanban, calendar drops, list reorder).
- Calendar: `@fullcalendar/react` (day/week/month/agenda); custom lightweight grid for the sprint timeline/Gantt.
- Charts (KPIs): Recharts.
- Dates: `date-fns` + `date-fns-tz` (timezone handling; storage convention in §4).
- NLP quick-add parsing: `chrono-node`.
- Forms: React Hook Form + Zod (schemas shared with backend via `packages/shared`).
- Command palette (⌘K): `cmdk`.
- Real-time: native `EventSource` against `/v1/events?ticket=…` with `Last-Event-ID` resume and a `reset` handler that invalidates TanStack Query caches (§11). Refetch-on-focus + light polling as belt-and-braces.
- **All API calls use relative `/v1` paths** — same origin in prod (container serves both) and in dev (Vite proxy). No `VITE_API_URL` needed.
- Auth client: **`oidc-client-ts`** (code flow + PKCE) against the Cognito pool. Works because the prod origin is HTTPS (App Runner) and dev is `localhost` (Cognito allows HTTP for localhost only). Avoid the heavy Amplify SDK.

**Backend (long-running Node server, containerized)**
- Node.js 20 + TypeScript.
- HTTP framework: **hono** on **`@hono/node-server`** — a long-lived 24/7 process. Serves:
  1. `/v1/*` API routes,
  2. `GET /v1/events` SSE,
  3. `GET /healthz`,
  4. **the built frontend** via `serveStatic` (files from `apps/web/dist` copied into the image) with SPA fallback to `index.html` for non-`/v1` GETs.
- ORM: **Drizzle ORM** + **postgres.js** (the `postgres` npm package — NOT node-postgres/`pg`). postgres.js also provides `sql.listen()` for LISTEN/NOTIFY.
- Migrations: `drizzle-kit generate` produces SQL migration files; the server runs Drizzle's programmatic `migrate()` **on boot under a Postgres advisory lock** (safe for restarts and deploy overlap). Same path locally and in prod — no `drizzle-kit push` outside throwaway prototyping.
- Validation: Zod (shared with frontend).
- Auth: verify the Cognito **ID token** on every request with `aws-jwt-verify` (JWKS cached; public endpoint, no credentials); extract `sub` + `email`; resolve workspace membership from DB.
- Web Push: `web-push` (VAPID keys from env).
- Scheduled jobs: `node-cron` in-process — stats rollups, iCal fetch, daily digest, reminder dispatch — each wrapped in `pg_try_advisory_lock` and written idempotently.

**Infra / DevOps**
- **No CDK, no CloudFormation.** `/deploy/deploy.sh` using the AWS CLI: ensure ECR repo exists → build → push → `apprunner create-service` (first run) or `start-deployment` (updates). Idempotent; readable; the entire infrastructure definition is ~1 screen of script.
- CI (optional but recommended): GitHub Actions with OIDC (no stored AWS keys): lint, typecheck, test → build image → push to ECR → `start-deployment`.
- Local: Docker Compose (Postgres + `api` + `web` dev server + optional `adminer` DB GUI).

**Monorepo layout** (pnpm workspaces)
```
/apps
  /web            # React frontend (built into the api image)
  /api            # hono server (HTTP + SSE + static), 24/7 process
/packages
  /shared         # Zod schemas, TS types, constants, permission maps
  /db             # Drizzle schema, migrations, query helpers, scoped client
/deploy           # deploy.sh (AWS CLI), GitHub Actions workflow
docker-compose.yml
Dockerfile        # multi-stage: build web + api -> ONE runtime image (local + prod)
plan.md
```

---

## 3. Toolchain to install (Claude Code: install before coding)

**Node toolchain / quality gates**
- `pnpm` — `npm i -g pnpm`
- TypeScript, `tsx`
- **ESLint** (flat config) + `@typescript-eslint` + `eslint-plugin-react-hooks` + `eslint-plugin-import`
- **Prettier** + `prettier-plugin-tailwindcss`
- **Vitest** (unit) + **Playwright** (e2e) + `@testing-library/react`
- **Husky** + **lint-staged** (pre-commit: lint + typecheck + format)
- **commitlint** + Conventional Commits

**Frontend libs**
`react-router-dom @tanstack/react-query zustand tailwindcss @dnd-kit/core @dnd-kit/sortable @fullcalendar/react @fullcalendar/daygrid @fullcalendar/timegrid @fullcalendar/interaction recharts date-fns date-fns-tz chrono-node react-hook-form zod cmdk lucide-react oidc-client-ts` + shadcn/ui init.

**Backend libs**
`hono @hono/node-server drizzle-orm drizzle-kit postgres aws-jwt-verify zod uuid node-cron web-push`
(Note: no `ws` — there is no WebSocket anywhere. No AWS SDK — the runtime makes zero AWS API calls.)

**Infra**
AWS CLI configured; Docker + Docker Compose. (That's all — no CDK libs.)

**Claude Code plugin/skill notes**
- Use the **frontend-design** skill/guidance when building UI so it doesn't look templated.
- Enable a **test-runner** integration so Vitest/Playwright run in the loop.
- Recommended editor extensions: ESLint, Prettier, Tailwind IntelliSense.

---

## 4. Data model — PostgreSQL relational schema [DECISION]

**Goal:** one Postgres database, workspace-isolated, plain-vanilla SQL so the hosted-DB choice stays deferred. Model with **Drizzle**. Every tenant-scoped table carries a non-null `workspace_id` with an index and FK; isolation is enforced in the query layer (§5), not by the client.

### Ownership & visibility model (this was missing in v1 — it is load-bearing)

- **Personal entities carry `owner_user_id` and are visible ONLY to their owner:** lists, folders, tags, filters, habits (and habit_logs via habit), focus_records, calendar_subscriptions, notifications, push_subscriptions. A workspace is a *tenant boundary*, not a "everyone sees everything" space.
- **Team entities are visible to project members** (+ Global Admin): projects, sprints, project tasks, their comments/attachments/activity.
- **A task lives in exactly one home: a personal list (`list_id`) XOR a project (`project_id`).** Personal-list tasks are visible only to the list owner. Project tasks are visible to project members. Enforce the XOR with a DB check constraint.
- Every user gets an auto-created default personal list per workspace: **Inbox**.
- **Global Admin administers the workspace (members, roles, projects, settings) but does NOT see other users' personal data.**
- Subtasks, checklist items, comments, attachments, reminders, and occurrences inherit the visibility of their parent task.

### Core tables

(columns abbreviated; add `created_at`, `updated_at`, soft-delete `deleted_at` where sensible)

- `workspaces` (id, name, settings jsonb, created_by, created_at)
- `users` (id = Cognito `sub`, **email unique**, display_name, avatar_url, timezone, prefs jsonb) — provisioned/updated on first login from ID-token claims
- `memberships` (workspace_id, user_id, role enum[`member`,`project_admin`,`global_admin`], joined_at) — **PK (workspace_id, user_id)**; the isolation + role source of truth
- **`invites`** (id, workspace_id, email, role, invited_by, created_at, accepted_at?) — unique open invite per (workspace_id, email); matched against the verified email claim at login → creates membership. No Cognito admin APIs.
- `folders` (id, workspace_id, **owner_user_id**, name, sort_order)
- `lists` (id, workspace_id, **owner_user_id**, folder_id?, name, color, emoji, background jsonb, view_mode, sort_order, is_inbox bool)
- `tags` (id, workspace_id, **owner_user_id**, name, color, parent_tag_id?) — self-FK for nesting
- `tasks` (id, workspace_id, list_id?, project_id? **[XOR check]**, sprint_id?, title, description_md, status enum[`open`,`in_progress`,`review`,`done`,`wontdo`] — **fixed set for v1 [DECISION]**, priority enum[`none`,`low`,`med`,`high`], **due_at timestamptz?**, **start_at timestamptz?**, **is_all_day bool**, **tz text**, **is_floating bool**, recurrence_rrule?, **repeat_from enum[`due`,`completion`]**, assignee_id?, estimate_points?, estimated_pomo?, **sort_order float**, created_by, completed_at?)
- `task_tags` (task_id, tag_id, **workspace_id**) — join table (workspace_id included per the tenant rule)
- **`task_occurrences`** (id, workspace_id, task_id, occurrence_date, status enum[`completed`,`skipped`], completed_at?) — unique (task_id, occurrence_date). Recurring tasks store the rule on `tasks`; occurrences are expanded from the RRULE at read time (next N); completing/skipping ONE occurrence writes a row here. `repeat_from='completion'` computes the next occurrence from `completed_at` instead of the rule date.
- **`task_dependencies`** (workspace_id, predecessor_task_id, successor_task_id) — **PK (predecessor, successor)**. Informational timeline connectors (not a scheduling solver).
- `subtasks` (id, task_id, workspace_id, title, is_done, sort_order, parent_subtask_id?) — nesting to 5 levels
- `checklist_items` (id, task_id, workspace_id, text, is_done, sort_order)
- `reminders` (id, task_id, workspace_id, remind_at, channel enum[`inapp`,`push`], rrule?, **dispatched_at?**) — email channel deferred (§15)
- **`notifications`** (id, workspace_id, user_id, type, payload jsonb, read_at?, created_at) — powers the bell, @mentions, assignments, reminder fan-in
- **`push_subscriptions`** (id, user_id, endpoint **unique**, keys jsonb /* p256dh, auth */, user_agent, created_at) — user-device-scoped (global like `users`, not tenant-scoped)
- `projects` (id, workspace_id, name, key, description, lead_user_id, status, color)
- `project_members` (project_id, user_id, workspace_id)
- `sprints` (id, workspace_id, project_id, name, goal, start_date, end_date, status enum[`planned`,`active`,`completed`])
- `habits` (id, workspace_id, **owner_user_id**, name, frequency jsonb, quantity_goal?, icon, archived_at?)
- `habit_logs` (id, workspace_id, habit_id, log_date, value, note) — unique (habit_id, log_date)
- `focus_records` (id, workspace_id, user_id, task_id?, habit_id?, type enum[`pomo`,`stopwatch`], started_at, duration_sec, completed bool)
- `comments` (id, workspace_id, task_id, author_id, body_md, created_at)
- `activity_log` (id, workspace_id, entity_type, entity_id, actor_id, action, meta jsonb, created_at)
- `attachments` (id, workspace_id, task_id, filename, size, mime, **data bytea**, created_by, created_at) — **stored in Postgres, 20 MB/file cap**, streamed through an authenticated endpoint. Access goes through a `StorageAdapter` interface (get/put/delete) so S3 is a later drop-in (§15).
- `filters` (id, workspace_id, user_id /* = owner */, name, rules jsonb) — custom smart lists
- `calendar_subscriptions` (id, workspace_id, user_id, ical_url, last_fetched_at, cached_events jsonb)
- `stats_rollups` (workspace_id, scope, period, metric, value, computed_at) — pre-aggregated KPI cache written by cron

### Date/time storage convention [DECISION]

- **Fixed-zone task** (`is_floating=false`): `due_at`/`start_at` are the exact instant (timestamptz); `tz` records the zone for display and RRULE expansion.
- **Floating task** (`is_floating=true`): `due_at` stores the wall-clock time *encoded as UTC* (e.g., "9:00" → `09:00Z`) and is re-interpreted in the viewer's timezone. Never convert floating times across zones.
- **All-day** (`is_all_day=true`): only the date part of `due_at` is meaningful.

### Ordering convention

- Drag-sort uses `sort_order` float (midpoint insertion). A background rebalance renumbers a list when the smallest neighbor gap drops below `1e-6` — this prevents float-precision exhaustion. (Column is named `sort_order`, not `order`, to avoid the SQL keyword.)

### Indexing / access patterns (no full scans)

- Everything tenant-scoped indexed on `workspace_id`.
- `tasks`: composite indexes on `(workspace_id, list_id, due_at)`, `(workspace_id, assignee_id, status)`, `(workspace_id, project_id, sprint_id, status)`, `(workspace_id, due_at)` for smart lists (Today/Next-7).
- `habit_logs (habit_id, log_date)`, `focus_records (workspace_id, user_id, started_at)`, `comments (task_id, created_at)`, `notifications (user_id, read_at)`, `task_occurrences (task_id, occurrence_date)`, `invites (workspace_id, email)`.
- Smart lists (Today/Tomorrow/Next 7/Inbox/Assigned-to-me/Completed/Won't-do/Trash) are SQL `WHERE` queries.

> KPIs are SQL `GROUP BY` queries over `tasks` + `activity_log`, cached into `stats_rollups` by cron.

---

## 5. Roles, permissions & data isolation [DECISION]

**Roles (per workspace, on `memberships`):**
- **Member** — CRUD own personal data (tasks/lists/tags/habits/focus); view projects they belong to; update tasks assigned to them; comment. Cannot manage members or delete others' projects.
- **Project Admin** — Member powers + create/edit/delete Projects & Sprints they lead; add/remove project members; assign tasks to any project member; reorder boards.
- **Global Admin** — administers their workspace: manage members & roles, all projects, settings. **Does not see other users' personal lists/tasks/habits.** Scoped to the workspace.

**Enforcement (non-negotiable):**
1. Every request extracts `userId` (+ `email`) from the verified Cognito ID token — **never** from the body.
2. A middleware resolves `{userId, workspaceId, role}` by reading `memberships` against the `X-Workspace-Id` header. **No membership → 403.** This is the isolation gate.
3. **Bootstrap-exempt routes** (JWT required, no `X-Workspace-Id`): `GET /v1/me`, `GET /v1/workspaces`, `POST /v1/workspaces`. A brand-new user has zero memberships and must still be able to call these. Login-time side effects: upsert `users` row from token claims; match & accept any open `invites` for the email.
4. **All DB access goes through a `scopedDb(workspaceId)` helper** that injects `workspace_id = $ws` into every query; personal-entity queries additionally inject `owner_user_id = $user`. Handlers never build raw workspace-less queries. Enforce via code review + an ESLint restriction on importing the raw Drizzle client outside `packages/db`.
5. Permission logic lives in `packages/shared/permissions.ts` as `can(role, action, resource)` — used by frontend (hide UI) and backend (authorize). **Backend is source of truth**; frontend gating is UX only.
6. **Mandatory isolation tests (CI-gating):**
   - Tenant: user A (workspace X) calling any `/v1/*` with `X-Workspace-Id: Y` → 403 + zero Y rows.
   - Personal privacy: user B in the SAME workspace cannot read/write user A's personal lists/tasks/habits/filters → 404/403 + zero rows.
7. Postgres **RLS** (`SET LOCAL app.workspace_id`) is a deferred defense-in-depth layer (§15) — `scopedDb` + the CI tests above are the v1 gate.

---

## 6. Personal productivity features (TickTick parity)

**6.1 Tasks**
- Quick-add with **natural-language parsing** (chrono-node): "Pay rent every 1st 9am !high #finance" → due + RRULE + priority + tag; highlight parsed tokens; allow revert.
- Detail pane (3rd column): markdown description, subtasks, checklist, priority, tags, dates, reminders, attachments, comments, activity.
- 4 priorities; drag-sort via `sort_order`; multi-select batch edit; bulk postpone.
- Recurrence via RRULE on the task + `task_occurrences` for per-date complete/skip; **repeat-by-completion vs by-due** via `repeat_from`; ends after N / on date.
- Won't-do, restart, duplicate, convert task↔note, copy link.
- Subtasks up to 5 nesting levels.

**6.2 Lists, Folders, Tags, Smart Lists**
- Lists with color/emoji/background; folders group lists. All owner-scoped (private per user).
- Nested tags (parent/child); tag-filtered cross-list views.
- Built-in smart lists: Inbox, Today, Tomorrow, Next 7 Days, Assigned to Me, Completed, Won't Do, Trash.
- **Custom smart lists / filters** with AND/OR logic on list+tag+date+priority+keyword (available to everyone).

**6.3 Views**
- **List view** (3-column: sidebar | tasks | detail).
- **Kanban** (group by status/tag/custom; @dnd-kit).
- **Timeline** (Gantt-lite: bars by duration, drag to change start/duration; connectors from `task_dependencies`).
- **Calendar** (day/3-day/week/month/agenda; drag task onto calendar to schedule; drag to reschedule).
- **Eisenhower Matrix** (4 quadrants; drag between; rules by priority/tag).

**6.4 Calendar & scheduling**
- Per-task timezone modes (fixed vs floating) per the §4 storage convention, via date-fns-tz.
- **iCal URL subscription** (read-only overlay); a cron job (advisory-locked) fetches & caches events. (Two-way Google/Outlook OAuth deferred — §15.)
- Sidebar mini-calendar to jump to a day.

**6.5 Reminders & notifications**
- Multiple reminders per task (no cap). v1 channels: **in-app** (notifications table + SSE) + **browser Web Push** (service worker + VAPID — works because the app is served over HTTPS). Email deferred (§15).
- Dispatcher: every-minute cron under advisory lock; claims due rows idempotently — `UPDATE reminders SET dispatched_at = now() WHERE remind_at <= now() AND dispatched_at IS NULL RETURNING *` — so a deploy-overlap second instance can never double-send.
- Recurring "Plan your day" digest (same pattern).

**6.6 Habits**
- Create (frequency, quantity goal, icon); auto/manual check-in; streak (current/best); monthly rate; yearly heatmap; archive/restore; show in calendar. Owner-scoped.

**6.7 Focus / Pomodoro**
- Pomo timer (configurable) + stopwatch; link to task/habit; focus records; stats (daily/weekly/monthly, trends, completion rate); optional ambient sound.

**6.8 Search & command palette**
- Global search across tasks/notes/comments (filter by task/list/tag) — Postgres full-text (`tsvector`) or `ILIKE` v1, always scoped to what the caller can see. ⌘K palette to navigate + run actions.

**6.9 Customization & account**
- Themes (dark default + accent color, §10); per-list backgrounds; adjustable density.
- Data export (CSV + JSON) and import (CSV + JSON; Todoist/MS-To-Do mappers later).
- Optional in-app PIN lock (client gate; real auth stays Cognito).

---

## 7. Projects (team collaboration)

**7.1 Project** — name, key (e.g. "WEB"), description, lead (Project Admin), members, status, color. Owns tasks (`project_id`) and sprints. Assignment restricted to project members.

**7.2 Task assignment** — assign to any project member; "Assigned to me" via indexed query; reassignment logged + notified (notifications table + SSE). Workload view: tasks-per-assignee so admins spot overload.

**7.3 Sprints** — name, goal, start/end; states planned → active → completed (one active per project, configurable). Backlog → drag tasks into sprint; `estimate_points` on tasks.

**7.4 Sprint views (all three required)**
- **Sprint Board (Kanban):** columns = the fixed v1 status set (To Do / In Progress / Review / Done); optional swimlanes by assignee; drag → status change + activity + live broadcast. (Custom column sets are deferred — §15.)
- **Sprint Calendar:** sprint tasks on a calendar by start/due; drag to reschedule within sprint; flag tasks outside the sprint window.
- **Task Timeline (Gantt-lite):** bars across the sprint range; dependency connectors from `task_dependencies` (informational, not a solver); drag to move dates; today-line.

**7.5 Project activity & comments** — per-task comments, per-project activity feed; @mention → notification row + SSE + push.

---

## 8. (removed) Subscriptions
**Explicitly out of scope.** No plans, billing, gating, or "premium" badges. All features on for all users. No upgrade CTAs anywhere.

---

## 9. KPIs, metrics & dashboards (SQL-computed)

Two dashboards: **Personal** and **Project/Team**. Live values query Postgres directly; expensive aggregates are cached into `stats_rollups` by an advisory-locked cron (e.g. every 15 min + on-demand refresh). All dashboards filterable by date range, project, assignee.

**Personal KPIs** (visible to self only)
- Tasks completed (day/week/month) + trend vs prior period.
- Completion rate = completed ÷ (completed + overdue-open).
- On-time rate = completed-before-due ÷ completed.
- Overdue count & aging.
- Focus time total + trend; avg session length; Pomo completion rate.
- Habit adherence % + longest streaks.
- Composite "achievement score" + levels.

**Project / Team KPIs** (visible to project members)
- **Sprint burndown** (ideal vs actual remaining points/tasks per day).
- **Velocity** (points completed per sprint, last N).
- **Cycle time** (in_progress → done) and **lead time** (created → done) — from `activity_log`.
- **Throughput** (tasks completed per week).
- **Cumulative Flow Diagram** (count per status over time → bottlenecks).
- **WIP per assignee**.
- **Scope change / spillover** (added mid-sprint; carried over).
- **Overdue & blocked counts** per project.
- **Assignee completion breakdown** (standup framing, not surveillance).

**Function matrices (requested):**
- **RACI-style assignment matrix** (members × task-groups → role).
- **Eisenhower matrix** (personal, urgent×important).
- **Effort×Impact matrix** (backlog: estimate vs priority).
- **Assignee×Status matrix** (heatmap of load by status).

Charts: Recharts. Matrices: CSS grid + color-scale cells.

---

## 10. UI/UX & design system — MATCH TICKTICK EXACTLY [DECISION]

**Goal:** replicate TickTick's look and layout closely (dark theme, blue accent). **If reference screenshots are provided alongside this plan, match them pixel-close; otherwise the specs below are the source of truth** (they were extracted from those screenshots). Default and primary theme is **dark**. A light theme is a later nicety, not required for v1.

### 10.1 Four-zone layout (this is the exact TickTick structure)
1. **Icon rail** — far left, ~56–64px, darkest shade. Vertical app switchers, top group: **Tasks** (checkmark, default), **Calendar**, **Pomodoro** (circle/timer), **Focus/Habit** (clock), **Search**, **Habit tracker** (star/ribbon). Bottom group (pinned): **Sync**, **Notifications** (bell), **Help** (?). User avatar sits at the very top of the rail.
2. **List sidebar** — ~260–300px, slightly lighter than the rail. Order top→bottom: **Today**, **Next 7 Days**, **Inbox** (each with a right-aligned count badge) → divider → **Lists** header (NO "used x/x" counter — unlimited, tiers removed) with lists + folders (folders expand/collapse, chevron on left; colored dot / red badge for priority/count on right) → **Filters** section (custom smart lists; empty-state helper text "Display tasks filtered by list, date, priority, tag, and more") → **Tags** section (empty-state helper "Categorize your tasks with tags. Quickly select a tag by typing #...") → divider → **Completed**, **Trash** pinned at bottom. Add the **Projects** section here too (below Lists) since Projects is our addition.
3. **Main content** — the active view. Header row: hamburger + view title (e.g. "Today") on the left; on the right a row of icons — **Suggested/AI** (lightbulb), **Sort** (up-down arrows), **⋯ More**. Below header: the **quick-add bar** ("+ Add task to \"Inbox\"" placeholder). Then task groups with collapsible headers ("Overdue 7", "Completed 30") — each group header has a chevron + count; "Overdue" shows a blue **Postpone** action on the right. Task rows: circular checkbox (color = priority), title, right-aligned meta (list name + due date; overdue dates in **red**). A faint notebook/pencil watermark shows in the empty right area.
4. **Right detail panel** — slides in when a task is selected: markdown description, subtasks, checklist, priority, dates, reminders, tags, attachments, comments, activity.

### 10.2 Exact color tokens (sampled from screenshots)
```css
:root[data-theme="dark"] {
  /* Surfaces — near-black, layered */
  --rail-bg:      #1B1B1B;   /* icon rail (darkest) */
  --sidebar-bg:   #202020;   /* list sidebar */
  --bg:           #191919;   /* main content canvas */
  --surface:      #242424;   /* popovers, cards, menus, detail panel */
  --surface-hover:#2C2C2C;   /* row/menu hover */
  --selected:     #2A2E37;   /* selected row (bluish tint) */
  --border:       #303030;   /* hairlines, dividers */

  /* Text */
  --text:         #E8E8E8;   /* primary */
  --text-muted:   #8A8A8A;   /* secondary / meta */
  --text-faint:   #5C5C5C;   /* disabled / watermark */

  /* Accent — TickTick blue */
  --accent:       #4772FA;   /* active date, OK/primary buttons, active nav, links, Postpone */
  --accent-hover: #3A63E8;
  --accent-soft:  #23304F;   /* subtle accent-tinted backgrounds */

  /* Priority flags (exact TickTick) */
  --p-high:       #D9534F;   /* red flag */
  --p-med:        #E8A33D;   /* yellow/amber flag */
  --p-low:        #4772FA;   /* blue flag */
  --p-none:       #8A8A8A;   /* outline flag */

  /* Status / semantic */
  --overdue:      #E5484D;   /* overdue dates in red */
  --success:      #4CAF83;
  --warning:      #E8A33D;
  --danger:       #D9534F;

  --radius:       8px;
  --shadow:       0 8px 28px rgba(0,0,0,.45);   /* popover shadow */
}
```

### 10.3 Task color-coding on the calendar (from the month screenshot)
Tasks on the calendar render as **left-border-accented bars** with a muted translucent fill of the list/tag color (desaturated, ~15–20% opacity fill + solid 3px left border in the full color). Palette of list colors observed: slate-blue, olive/green, teal, amber/brown, muted purple. Each bar: small checkbox + title (+ right-aligned time like "7:00 AM"). Month grid: 7 columns, day-number top-left, **today** = solid blue (`--accent`) circle on the date number. Weekday header row muted. Support Month/Week/Day/Agenda via the "Month ▾" dropdown; top-right has `+`, view dropdown, `‹ Today ›` nav, and `⋯`.

### 10.4 Specific components to replicate (seen in screenshots)
- **Date picker popover:** tabs **Date | Duration**; quick-row icons (today ☀, tomorrow, +7 days, evening/night 🌙); month calendar with blue selected day; expandable rows **Time ›**, **Reminder ›**, **Repeat ›**; footer **Clear** (outline) + **OK** (blue). Build exactly this.
- **Quick-add "+" menu:** top row of **priority flags** (red/yellow/blue/outline); then **Inbox ›** (opens a list picker with search + checkmark on current), **Tags ›**, **Attachment**, **Add from Template**, divider, **Input Box Setting**. The list picker sub-popover has a search field and list rows with icons (Inbox/list/folder) + checkmark.
- **View menu (⋯):** three view-toggle icons at top (**List** / **Kanban** / **Timeline**), then **Hide Completed**, **Hide Details**, **View Options**, **List Activities**, **Print ›**.
- **Sort control** (up-down arrows icon) and **Suggested/AI** (lightbulb) in the header.
- **Group headers:** "Overdue 7" collapsible with right-aligned blue **Postpone**; "Completed 30" collapsible.
- **Checkboxes:** circular; colored ring by priority; filled check when done; completed rows dimmed/strikethrough.

### 10.5 Typography & spacing
- UI font: system stack / Inter, matching TickTick's clean sans. Task titles ~14–15px, meta ~12–13px muted. Comfortable row height (~40px). 4px spacing scale. Minimal borders — rely on background-shade layering (rail < sidebar < canvas < surface) rather than lines.
- Use the **frontend-design** skill for fidelity, but the target is deliberately "looks like TickTick," not a novel aesthetic.

> Note: any "Premium only / Upgrade Now" banners visible in reference screenshots must **NOT** be reproduced — all features are free for everyone (tiers removed).

---

## 11. API surface (all under `/v1`, all workspace-scoped)

Every route requires `Authorization: Bearer <cognito-id-token>` + `X-Workspace-Id` header (validated against membership), **except**: the bootstrap-exempt routes (§5.3) and the SSE stream itself (ticket auth below). Representative endpoints (implement full CRUD per entity):

```
GET    /v1/me                          -> profile + workspaces + role in current ws   [no X-Workspace-Id]
GET    /v1/workspaces                                                                 [no X-Workspace-Id]
POST   /v1/workspaces                  -> creator = Global Admin                      [no X-Workspace-Id]
GET    /v1/workspaces/:id/members      -> (admin)
POST   /v1/workspaces/:id/invites      -> (admin) invite by email (matched at that user's next login)
PATCH  /v1/workspaces/:id/members/:uid -> (admin) change role

GET    /v1/tasks?view=today|list:<id>|assignee:me|filter:<id>
POST   /v1/tasks ; PATCH /v1/tasks/:id ; DELETE /v1/tasks/:id
POST   /v1/tasks/:id/complete | /wontdo | /restart
POST   /v1/tasks/:id/occurrences/:date/complete | /skip     -> recurring instances
POST   /v1/tasks/batch                 -> bulk edit/postpone/move

CRUD   /v1/lists, /v1/folders, /v1/tags, /v1/filters         (owner-scoped)

CRUD   /v1/projects
GET    /v1/projects/:id/board?sprint=<id>
CRUD   /v1/projects/:id/sprints
GET    /v1/projects/:id/timeline?sprint=<id>
GET    /v1/projects/:id/kpis?from=&to=

CRUD   /v1/habits ; POST /v1/habits/:id/checkin
GET/POST /v1/focus ; GET /v1/focus/stats
GET/POST /v1/tasks/:id/comments

POST   /v1/tasks/:id/attachments       -> multipart upload, <=20MB (Postgres bytea via StorageAdapter)
GET    /v1/attachments/:id             -> authenticated stream (Content-Disposition)
DELETE /v1/attachments/:id

GET    /v1/notifications ; POST /v1/notifications/:id/read ; POST /v1/notifications/read-all
POST   /v1/push/subscribe ; DELETE /v1/push/subscribe        -> Web Push endpoints

GET    /v1/stats/personal?from=&to=
GET    /v1/search?q=
GET    /v1/export?format=csv|json ; POST /v1/import

POST   /v1/events/ticket               -> one-time SSE ticket (30s TTL), normal auth headers
GET    /v1/events?ticket=<t>           -> SSE stream (text/event-stream), supports Last-Event-ID
```

- Handlers thin; logic in `packages/db` (queries) + `packages/shared` (validation/permissions).
- Zod-validated payloads; consistent error envelope `{error:{code,message}}`.

**SSE mechanics (implements the §0 real-time decision):**
1. **Ticket:** native `EventSource` cannot send `Authorization`/`X-Workspace-Id` headers, and putting the raw JWT in a query string would leak it into access logs. So the client first calls `POST /v1/events/ticket` (normal auth) → single-use ticket, 30s TTL, bound to `{userId, workspaceId}`. Then opens `EventSource('/v1/events?ticket=…')`.
2. **Short-lived streams:** App Runner terminates any response at ~120s. The server sends `retry: 2000`, a heartbeat comment every 25s, and monotonically increasing event ids; it may also gracefully end streams at ~110s. `EventSource` reconnects automatically — **but tickets are single-use, so the client's reconnect wrapper fetches a fresh ticket on each `error`/close and reopens the stream.**
3. **Resume:** the reconnect wrapper passes the last seen event id (query param `last=`, mirroring `Last-Event-ID`). Each instance keeps a small in-memory ring buffer (~last 5 minutes) per workspace; if the id is found, missed events are replayed; if not (restart/eviction), the server sends `event: reset` → client invalidates all active TanStack Query caches. Correctness never depends on the buffer.
4. **Fan-out:** every mutation publishes `NOTIFY ws_events, '<json>'` with a small payload `{workspaceId, eventId, type, entity, entityId}` (NOTIFY payloads must stay < 8KB — send ids, not documents; clients refetch details). Every API instance holds ONE dedicated LISTEN connection and forwards received events to its local SSE subscribers for that workspace + appends to its ring buffer. This works identically with 1 instance or N, locally and in prod.

---

## 12. Testing & quality gates

- **Unit (Vitest):** `can()` permissions, RRULE expansion + occurrence logic (by-due vs by-completion, skip), chrono parsing, KPI SQL builders, scopedDb helper, floating/fixed date convention round-trips.
- **Integration:** run handlers against a **real Postgres** (Docker/Testcontainers); seed fixtures; assert queries are indexed (EXPLAIN in a perf smoke test).
- **Isolation tests (mandatory, CI-gating):**
  - Tenant: workspace X (user A) vs workspace Y (user B) — every `/v1/*` call by A with `X-Workspace-Id: Y` → 403 + zero Y rows.
  - Personal privacy: user B in the same workspace cannot read/write user A's personal lists/tasks/habits/filters.
- **Permission tests:** {role × action} matrix against `can()` and live endpoints.
- **SSE tests:** ticket is single-use + expires; stream resumes with `last=` replay; stale id → `reset`; a mutation on one API instance reaches a subscriber connected to another instance (LISTEN/NOTIFY path, two server processes against one Postgres).
- **Job tests:** two concurrent schedulers → each cron runs exactly once (advisory lock); reminder dispatch is idempotent under concurrency (claim-by-UPDATE).
- **Attachment tests:** 20MB cap enforced; stream round-trip; visibility follows the parent task.
- **E2E (Playwright):** quick-add, drag task to calendar, move card across sprint board (assert live SSE update), complete task updates burndown.
- **Static:** ESLint (error on `any` in shared/db), `tsc --noEmit`, Prettier check — pre-commit + CI.
- Coverage target: 80% on `packages/shared` + `packages/db`.

---

## 13. Deployment (script, not CDK) & local Docker

**Container image (`Dockerfile`, ONE image serving everything):**
- Multi-stage: (1) install workspace deps → (2) build `apps/web` (Vite) → (3) build `apps/api` (tsc/esbuild) → (4) runtime: `node:20-slim`, copies api dist + web dist + migration files. On boot: acquire advisory lock → run Drizzle `migrate()` → start hono server on `PORT` (serves `/v1`, SSE, `/healthz`, and the static frontend with SPA fallback).
- A `dev` stage runs `tsx watch` with mounted source for compose; the final stage is what deploys. Same Dockerfile, same base, same code path.

**AWS deploy — 3 services total (Cognito + App Runner + ECR):**
- `/deploy/deploy.sh` (`pnpm deploy`): ECR login → ensure repo → `docker build` → push → **create** the App Runner service on first run / **start-deployment** on updates. One screen of AWS CLI; no CloudFormation state, no `cdk bootstrap`.
- App Runner service config: 0.25 vCPU / 0.5 GB; health check `GET /healthz`; **min 1 / max 1 instance [DECISION]** — LISTEN/NOTIFY already makes multi-instance safe for events and crons are advisory-locked, but max 1 keeps v1 reasoning simple and cheap (~$12–15/month always-on); raise max later if ever needed. Max concurrency ~100 — note that **each open SSE stream occupies one concurrency slot**; fine for an internal team on one instance.
- **IAM: the App Runner instance role needs ZERO permissions** — the runtime makes no AWS API calls (JWKS is a public HTTPS endpoint; invites are DB rows; attachments are in Postgres). Only the standard ECR access role (for image pulls) exists, created once by the script.
- **Cognito app client config (one-time, manual or scripted):** add callback/logout URLs `https://<apprunner-url>/auth/callback` and `http://localhost:5173/auth/callback` (Cognito permits HTTP for localhost only). Enable the code grant + PKCE; enable `USER_PASSWORD_AUTH` on the dev pool client for the token-minting script.
- **First-deploy ordering:** the image must exist in ECR before the App Runner service can be created — the script does build+push first, so this is handled; don't reorder it.
- **`DatabaseStack` equivalent — still DEFERRED.** The app only needs `DATABASE_URL`. When ready: **Neon/Supabase** (zero additional AWS surface, serverless Postgres, free tiers) or **Aurora Serverless v2 / RDS** (note: App Runner → private RDS requires a one-time VPC connector — config, not code). Caveat either way: the LISTEN connection must be a **direct** connection (transaction-mode poolers like PgBouncer break LISTEN/NOTIFY; use the direct/session endpoint for that one connection).

**Local Docker (`docker-compose.yml`):**
- `postgres:16` (port 5432, named volume) + optional `adminer` (GUI, port 8081).
- `api` — same Dockerfile (`dev` stage), `DATABASE_URL` → local postgres, hot-reload via mounted src. Migrations run on boot exactly like prod.
- `web` — Vite dev server on 5173, **proxy `/v1` (incl. SSE) → api**, so the browser sees one origin locally too.
- Seed script: demo workspace/users/lists/tasks/projects/sprint.
- **Auth locally:** verify real Cognito dev-pool ID tokens (`aws-jwt-verify`, JWKS cached). `pnpm dev-login` mints a token via Cognito `USER_PASSWORD_AUTH` (public app-client call — needs no AWS credentials).
- One command: `pnpm dev` → compose up + migrate + seed + open browser.

**Env vars:**
```
DATABASE_URL=postgres://user:pass@localhost:5432/flowtick   # local now; hosted Postgres later
COGNITO_USER_POOL_ID=   (provided)
COGNITO_CLIENT_ID=      (provided)
COGNITO_REGION=
PORT=8080
APP_URL=http://localhost:5173        # public origin (the App Runner URL in prod) — used in links/digests
VAPID_PUBLIC_KEY=                    # npx web-push generate-vapid-keys (one-time)
VAPID_PRIVATE_KEY=
VITE_COGNITO_AUTHORITY= VITE_COGNITO_CLIENT_ID=   # frontend oidc-client-ts config
```
No `WEB_ORIGIN`/CORS vars (same origin), no `VITE_API_URL` (relative `/v1`), no bucket vars (no S3).

---

## 14. Build phases (in order; each gated by its acceptance criteria)

**Phase 0 — Foundations**
Monorepo + pnpm + TS + ESLint/Prettier/Husky; single-image Dockerfile + Docker Compose (Postgres + api + web); Drizzle schema + generated migrations + boot-time migrate + seed; `packages/shared` (Zod, permissions) + `packages/db` (scopedDb).
*Done when:* `pnpm dev` boots web+api+postgres; migrations+seed run on boot; `pnpm test` runs.

**Phase 1 — Auth + Workspaces + Isolation + Walking-skeleton deploy**
Cognito ID-token middleware; membership gate + bootstrap-exempt routes; login-time user upsert + invite matching; workspace switcher; roles + `can()`; both mandatory isolation tests; SSE plumbing end-to-end (ticket → stream → LISTEN/NOTIFY → resume/reset). **Then deploy the skeleton via `pnpm deploy` and verify on the real App Runner URL:** Cognito login works over HTTPS, and the SSE stream survives the ~120s cap via reconnect+resume.
*Done when:* isolation + permission tests pass; user can create/switch workspaces; the skeleton is live on App Runner with working login and observed SSE resume behavior.

**Phase 2 — Core tasks + lists + tags + list view**
Task CRUD, quick-add (chrono), lists/folders/tags (owner-scoped), smart lists, detail pane, drag-sort (+rebalance), recurrence + occurrences; live task updates over SSE.
*Done when:* full personal task flow end-to-end; smart lists indexed; edits broadcast live; per-occurrence complete/skip works.

**Phase 3 — Views**
Kanban, Calendar (drag-to-schedule), Timeline (+dependencies), Eisenhower Matrix, custom filters.
*Done when:* all five views render the same data; drag interactions persist + broadcast.

**Phase 4 — Projects + Sprints + team**
Projects, member subset, assignment, sprints, Sprint Board + Sprint Calendar + Task Timeline, comments/activity, @mentions → notifications.
*Done when:* a Project Admin runs a full sprint; Member sees only permitted actions; board moves are live; personal data stays private.

**Phase 5 — Habits + Focus**
Habit tracking + heatmap; Pomodoro + focus records + stats.
*Done when:* streaks and focus stats compute correctly.

**Phase 6 — KPIs + dashboards**
Advisory-locked cron rollups into `stats_rollups`; personal + project dashboards; burndown, velocity, CFD, cycle time, matrices.
*Done when:* dashboards read cached rollups + live SQL; burndown updates as tasks close.

**Phase 7 — Notifications, search, export/import, polish**
Web Push (VAPID + `push_subscriptions`) + idempotent reminder dispatcher, daily digest, notifications bell, global search, ⌘K palette, CSV/JSON export+import, iCal subscription, attachments UI, theming/accent picker, app-lock PIN, accessibility pass, optional PWA manifest (works — we're HTTPS).
*Done when:* reminders fire once and only once; export re-imports cleanly; keyboard/ARIA pass.

**Phase 8 — Production hardening**
CI pipeline green end-to-end (OIDC → build → push → deploy); Playwright smoke tests against the App Runner URL; decide the hosted DB (or keep external) and point `DATABASE_URL` at it; final full isolation + permission run in CI; short runbook (deploy, rollback = redeploy previous tag, env rotation).
*Done when:* the production URL serves app + API + SSE with Cognito auth; all gates green in CI; runbook exists.

---

## 15. Non-goals / deferred (v1)

- **Hosted-DB choice** (Neon/Supabase vs Aurora Serverless v2 vs RDS) — deferred; app is portable via `DATABASE_URL`.
- **S3 attachment storage** — deferred; `StorageAdapter` interface keeps it a drop-in. (Postgres bytea is the v1 store.)
- **Email notification channel (SES)** — deferred; in-app + Web Push cover v1.
- **Custom kanban column sets / custom statuses** — deferred; v1 ships the fixed status enum.
- **Postgres RLS** as defense-in-depth under `scopedDb` — deferred hardening.
- Native mobile/desktop apps (responsive web + optional PWA in Phase 7).
- Two-way Google/Outlook OAuth calendar sync (iCal read-only covers v1).
- AI features (voice-add, transcription, MCP) — leave a `/v1/ai/*` namespace; not built v1.
- Lambda / API Gateway / CloudFront / SSM / SES / CDK — **not used, by design.**

---

## 16. Definition of done (whole project)

- All §14 acceptance criteria met.
- Both isolation tests (tenant + personal privacy) and permission tests green in CI.
- One-command local (`pnpm dev`); one-command deploy (`pnpm deploy`); same Dockerfile both places.
- **AWS footprint is exactly: Cognito + App Runner + ECR.** The runtime container makes zero AWS API calls and its IAM role has zero permissions.
- One HTTPS URL serves frontend + API + SSE; SSE survives App Runner's ~120s cap via ticket + resume + LISTEN/NOTIFY.
- No subscription/billing code anywhere.
- Data layer is plain Postgres via Drizzle — hosted DB is a `DATABASE_URL` swap.
- Lint/typecheck/tests pass; 80% coverage on logic packages.
- UI matches TickTick's four-zone dark layout + blue accent (§10); no Premium/Upgrade banners anywhere.
