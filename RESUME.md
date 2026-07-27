# FlowTick — build checkpoint

_Last updated: 2026-07-10 — **Waves 0–3 ALL COMPLETE and merged on `main`.**_

## Verified state of `main`
- **390 tests green** (shared 131, db 32, api 227), typecheck/lint clean, web + api builds pass.
- Live smoke-tested on http://localhost:8787 (`pnpm dev` or `run.cmd`; local API port 8787 —
  8080 is Windows-reserved on this machine; prod container uses 8080 via env).
- v1 feature-complete (plan.md Phases 0–7) PLUS app-frame fixes (calendar page, theme
  toggle, profile menu, sidebar collapse, member management, workspace creation) PLUS
  **Wave 3**: undo toasts, keyboard triage (j/k/e/1-4/t/w, ? = cheatsheet), multi-select
  batch bar, My Work view, /task/:id deep links + copy-link, time-spent + duration on
  tasks, task templates, credential-gated Google/Outlook two-way calendar sync
  (busy overlay + FlowTick push calendar; dormant until GOOGLE_*/MS_* env vars set —
  setup steps in .env.example), and opt-in auto-scheduling (Settings toggle, default
  OFF; preview→apply→clear; working hours/days prefs; server-side flag gates the API).

## Remaining work
1. **AWS deploy (Phase 8)** — blocked on user: Docker Desktop, AWS credentials, Cognito
   pool IDs. Steps in `deploy/README.md`; `deploy/deploy.sh` ready.
2. **Calendar sync activation** — blocked on user: Google Cloud OAuth client and/or Azure
   app registration; paste ids/secrets into env (see `.env.example`), restart, Connect.
3. Optional backlog (discussed, not requested): daily planning ritual, AI standup/weekly
   review (/v1/ai/* reserved), WIP limits, week-start setting, onboarding seed.
4. **Entra ID SSO** (see `docs/superpowers/specs/2026-07-13-entra-id-sso-design.md`) —
   portal setup in progress. Entra app registration client secret set to 730-day
   expiry (chosen for low maintenance overhead, no auto-rotation built yet) —
   **TODO: configure secret auto-rotation** (Entra ID supports federated
   credentials / workload identity to avoid secrets entirely, or a scheduled
   rotation via Microsoft Graph + updating the Cognito IdP config) before that
   expiry date arrives.
   - **TODO: decide "Visible to users?"** on the Enterprise Application
     (currently No). No does not affect sign-in or the "no assignment
     needed" behavior — it only controls whether FlowTick shows up as a
     tile in the Microsoft "My Apps" launcher. Revisit if people should be
     able to discover/launch it from myapps.microsoft.com instead of a
     bookmarked link.
   - **Constraint: tenant is on Entra ID Free** — group-to-app-role
     assignment isn't available (needs Premium P1/P2). Assigning individual
     users to each role directly instead. **TODO: consider P1 upgrade later**
     if the team grows enough that per-person role assignment becomes a
     maintenance burden.
   - Live end-to-end login test passed: Entra sign-in → Cognito → FlowTick, no
     password screen. Root cause of an earlier redirect loop: the API's own
     `.env` didn't have `COGNITO_*` set, so it was verifying real Cognito
     tokens with the dev HS256 verifier and always 401ing — fixed by adding
     `process.loadEnvFile()` to `scripts/dev.mjs` (Node's built-in .env
     loader; tsx/node don't do this automatically) plus a root `.env`.
   - Company workspace decided: `9f4fbbcf-a9b0-4c9b-b6ca-5cd83d3176e3`
     ("PCM", created by naman@pcmtech.com). A duplicate "PCM" workspace
     created by a second test login (aws@pcmtech.com) was deleted — expected
     until Task 4 (auto-provisioning) lands, since every zero-membership
     login currently creates its own workspace via the normal UI flow.
   - Using the free Cognito-provided domain prefix (`*.auth.<region>.amazoncognito.com`)
     for the Hosted UI for now, not a custom domain (no DNS/ACM cert set up
     yet). **TODO: add a custom domain later** (e.g. `login.flowtick.<company>.com`)
     if a branded login URL is wanted — requires an ACM certificate + DNS
     CNAME; switching later just means updating the Cognito domain config
     and the Entra redirect URI + `VITE_COGNITO_AUTHORITY`/callback URLs to
     match the new domain.

Repo is LOCAL-ONLY (no remote) — user pushes to their own GitHub themselves; never push.

## Subtasks-as-tasks redesign (2026-07-22/23) — COMPLETE, on branch fix/docker-compose-dev-stack
Subtasks are now full task rows via `tasks.parentTaskId` (self-FK, cascade),
single-level nesting only. Old `subtasks`/`checklistItems` tables + all their
CRUD/endpoints/client-hooks/types DROPPED. 12 commits (002f65c..cde2e3e).
Spec: docs/superpowers/specs/2026-07-22-subtasks-as-tasks-design.md
Plan: docs/superpowers/plans/2026-07-22-subtasks-as-tasks.md
- Guard `assertValidParent` (packages/db/src/tasks/subtaskGuards.ts): single-level
  (parent can't itself have a parent → 400) + same-home (workspace/list/project → 400),
  missing parent → 404. Called on every set-parentTaskId path (taskRepo + projectsDb, create+update).
- Children excluded from top-level list/board/backlog + all sidebar/workload counts
  (parentTaskId IS NULL). EXCEPTION: date-scoped views (today/next7/range/calendar)
  surface a dated child standalone with a "↳ parent" tag, returned FLAT (no nested
  subtasks array) to avoid double-render; today/next7 badges count dated children to match.
- Counts are top-level-only elsewhere. Cascade soft-delete hides children with parent
  (restore does NOT cascade-restore — documented).
- UI: shared SubtaskSection in both detail panels; collapse/expand + count badge in
  list + project backlog; board card done/total badge (no child cards); calendar parent tag.
- Migration 0003_flawless_pandemic.sql applied cleanly to local dev DB (verified: column
  present, old tables gone, existing projects intact).
- GATES GREEN: typecheck (4 pkgs) EXIT 0, lint EXIT 0, 428 tests pass (134 shared/35 db/259 api), web build OK.
- Final whole-branch review done inline (subagent kept dropping on network); no Critical findings.
- Fast-tracked: per-task LLM reviews consolidated into one final review; tasks batched by
  compile-coupling. Two subagent stalls/API-drops recovered by resetting uncommitted work
  and re-dispatching smaller (lesson: commit after each sub-task).
- PENDING: authenticated UI click-through smoke test (blocked by MS SSO — user doing it
  themselves). Branch NOT yet landed/merged — awaiting user decision on merge/PR/push.
- Demo seed scripts (scripts/seed-*.ts) migrated to parentTaskId child tasks.

## Email notifications (2026-07-23) — CODE-COMPLETE, on branch feat/email-notifications
Email added as a third notification delivery channel (alongside in-app + Web Push),
env-gated via SES. Spec: docs/superpowers/specs/2026-07-23-email-notifications-design.md;
plan: docs/superpowers/plans/2026-07-23-email-notifications.md.
- Email channel: `emailService.ts` mirrors `pushService.ts` (env-gated, mock-seamed,
  never throws); SES via `@aws-sdk/client-sesv2` — a DELIBERATE, documented exception to
  the "no AWS SDKs at runtime" rule (noted in CLAUDE.md). Missing SES_REGION/EMAIL_FROM
  → email silently disabled (no-op), exactly like push without VAPID.
- 6 events: reminder + daily digest (existing, now also email), assigned-to-you,
  @mention-in-comment, added-to-a-project, and workspace-invite (email-only, transactional,
  ignores per-user toggles). All others respect `users.prefs.email` + the per-event toggle.
- Prefs + unsubscribe: `users.prefs.email` = EmailPrefs { enabled, reminders, digest,
  assignments, mentions, projectAdds } (all bool, default true; `normalizeEmailPrefs` in
  @flowtick/shared). Settings → "Email notifications" section reads/writes them via
  PATCH /v1/me/prefs (email sub-key). Public `GET /v1/notify/unsubscribe?token=` (HMAC over
  UNSUBSCRIBE_SECRET, no auth) flips a category off; every email carries a manage/unsubscribe
  footer link (CAN-SPAM).
- Env vars (all blank in deploy/.env.prod.example, dormant until set): SES_REGION,
  EMAIL_FROM, EMAIL_REPLY_TO, UNSUBSCRIBE_SECRET.
- PENDING — Workstream B (infra, NOT yet done): SES domain/identity verification,
  flowtick.pcmtech.com custom domain, and SES production access (to send to unverified
  recipients / leave the sandbox). Email stays dormant in prod until these land + the env
  vars are set. Branch NOT yet merged.

## Email notifications + prod hardening (2026-07-24) — DEPLOYED to prod
Merged to main + deployed: PR #2 (subtasks/permissions/calendar/ECS), #3 (CI fix),
#4 (email notifications + cross-account SES), #5 (DB secret rotation resilience).
Prod on ECS Express Mode service flowtick-4c6f (task def :9+), 462 tests green.

- **Email (SES) LIVE, cross-account**: app (acct 357644040319) assumes
  `arn:aws:iam::628316169362:role/flowtick-ses-sender` (env SES_ROLE_ARN) to send via
  the org's production SES; pcmtech.com verified in us-east-1 (out of sandbox).
  EMAIL_FROM=no-reply@flowtick.pcmtech.com (subdomain of verified pcmtech.com —
  SEND NOT YET VERIFIED end-to-end; if SES rejects the subdomain, fall back to
  no-reply@pcmtech.com — one env change + redeploy). 6 events wired; per-user prefs
  in users.prefs.email + Settings UI + unsubscribe token endpoint.
- **DB rotation resilience LIVE**: DB_SECRET_ARN set → app reads the RDS password from
  Secrets Manager at runtime (~30s cached provider, postgres.js async password fn), so
  RDS-managed rotation self-heals with no redeploy. Boot log confirmed:
  `[db] password source: Secrets Manager (…a0ace-msbhrF)`. Task role
  flowtick-ecs-task-role has secretsmanager:GetSecretValue on the RDS secret.

### PROD INCIDENT 2026-07-24 (resolved) — root-caused + permanently fixed
RDS master password auto-rotated (rds!db- managed secret) → static DATABASE_URL went
stale → prod 503. Amplified by Express Mode CANARY + circuit-breaker/alarm rolling back
to the equally-broken baseline. Fixed: refreshed password, broke the rollback loop
(temporarily disabled CB+alarm, forced fresh task def, then RESTORED CB+alarm+minH=100),
and shipped the Secrets Manager runtime provider (PR #5) so it can't recur.

### STILL OPEN (both need the user)
- **Email send-test**: log into prod, trigger an invite/assign; confirm delivery from
  no-reply@flowtick.pcmtech.com (watch SES stats + task logs). Subdomain-from is the
  one unverified assumption.
- **Phase 4 custom domain** flowtick.pcmtech.com: ACM cert + DNS→ALB + Cognito callbacks
  + APP_URL. App currently on fl-946e90da24da4bc1bf88f9dea9cef725.ecs.us-east-1.on.aws.

## Custom domain + WAF (2026-07-24) — LIVE
- **https://flowtick.pcmtech.com** live: ACM cert (us-east-1, DNS-validated) on the
  Express ALB's :443 listener; listener host-header rule routes BOTH the custom domain
  and the fl-*.ecs.us-east-1.on.aws host to the service. DNS: CNAME flowtick.pcmtech.com
  → ecs-express-gateway-alb-b50d0657-1789792575.us-east-1.elb.amazonaws.com.
  Cognito app client has the flowtick callback/logout URLs; frontend redirect is
  origin-relative so no rebuild was needed. APP_URL=https://flowtick.pcmtech.com deployed.
- **AWS WAFv2 web ACL `flowtick-waf`** (REGIONAL) associated with the ALB: AWS
  CommonRuleSet + KnownBadInputs + AmazonIpReputationList + rate-limit 3000/5min per IP.
- **Durability**: deploy.sh re-asserts the listener cert + host rule + WAF association on
  every redeploy (gated on CUSTOM_DOMAIN / CUSTOM_DOMAIN_CERT_ARN / WAF_ACL_ARN) because
  Express Mode owns the ALB and can reset listener config. VERIFIED: domain + WAF survived
  a full redeploy. Pass these env vars to deploy/deploy.sh on every prod deploy:
    CUSTOM_DOMAIN=flowtick.pcmtech.com
    CUSTOM_DOMAIN_CERT_ARN=arn:aws:acm:us-east-1:357644040319:certificate/34813aa0-61e7-4cdf-afc8-fdff7eeeadab
    WAF_ACL_ARN=arn:aws:wafv2:us-east-1:357644040319:regional/webacl/flowtick-waf/5a78b151-33ad-4c88-be96-9b619e132874
- Email confirmed delivering (cross-account SES) from no-reply@flowtick.pcmtech.com.

## Responsive UI overhaul (2026-07-24/25, branch `feat/responsive-ui`) — code complete
Spec: `docs/superpowers/specs/2026-07-24-responsive-ui-design.md`; plan:
`docs/superpowers/plans/2026-07-24-responsive-ui.md` (Phases 1–5, all done).
- **Tiers** (`apps/web/src/lib/useBreakpoint.ts`): phone `<640` / tablet `640–1023` /
  desktop `≥1024` — Tailwind `sm:`/`lg:` does the work; the hook only drives the few
  structural swaps CSS can't express. **Desktop (≥1024) is deliberately unchanged.**
- **Shared shell** `components/layout/ResponsiveShell.tsx` — every route (task views +
  the 8 standalone pages) renders through it; it owns the rail/sidebar/nav/detail zones.
- **Mobile nav** `components/nav/`: BottomTabBar (phone, 5 tabs + "More" sheet, 44px
  targets, safe-area padding), MobileHeader (phone+tablet: hamburger, section title,
  search/bell/profile on phone), NavDrawer (slide-in Sidebar, focus-trapped).
- **Detail as full screen** on phone/tablet (personal + project task panels); side panel
  on desktop.
- **Heavy views**: kanban status switcher on phone; calendar agenda (`listWeek`) default +
  Unscheduled tray in a sheet; gantt narrower labels + bounded scroll; backlog hides
  secondary meta; stats matrices wrapped in bounded `overflow-x-auto`.
- **Overlays as sheets** (`components/ui/Sheet.tsx`): "More" menu, calendar tray, and on
  phone the command palette / notifications / profile menu render their existing content
  in a full-width bottom sheet (tablet/desktop keep the popovers). Rail search dropdown
  is width-safe on phone.
- **Gates green**: `pnpm typecheck`, `pnpm lint`, `pnpm test` (462 tests), `pnpm build`
  all EXIT 0. Width sweep at 375/800/1280 on the reachable surface: no horizontal body
  scroll, no console errors.
- **PENDING THE USER — authenticated visual pass.** Local + prod sit behind Cognito, which
  the agent can't log into, so only the login screen was verifiable in a browser. Please
  walk Today / Calendar / a Project board / Gantt / Stats / Settings and open a task on a
  real phone and tablet (and check the ⌘K palette, bell and profile sheets). Also worth a
  look: `env(safe-area-inset-*)` padding is in place but only takes effect with
  `viewport-fit=cover` in `apps/web/index.html` (deliberately NOT added — adding it would
  push content under the status bar/notch and needs a device to tune).

## Responsive UI DEPLOYED to prod (2026-07-24)
PR #6 merged (main 70a280e); deployed as image `flowtick:70a280e` (task def :12).
Verified live: served bundle `assets/index-Ba2ftAiA.js` contains the mobile-nav code
(safe-area-inset-bottom) + both tier breakpoints (640/1024); `viewport-fit=cover` in
index.html; WAF `flowtick-waf` still attached; healthz 200 with ZERO downtime.
NOTE ON VERIFYING EXPRESS-MODE DEPLOYS: don't trust one healthz 200 or `taskArns[0]`
(that can be the OLD draining task). During the ~3-min CANARY the ALB alternates
between old/new, so check the SERVED FRONTEND BUNDLE HASH and require 3 CONSECUTIVE
hits — a single hit is just a 5% canary sample.

### STILL OPEN
- **Device pass (user)**: no authenticated phone layout was ever rendered by tooling
  (Cognito blocks it). Walk on a real phone + tablet: /project/:id (header wrap +
  scrolling tab strip), /habits (one-pane), a task detail (full-screen + platform Back),
  board (status switcher), calendar (agenda + tray sheet).
- **Deferred responsive follow-ups**: ProjectsSidebar not in the small-tier drawer; no
  phone equivalent for Sync/Help rail buttons; NavDrawer needs `inert` for keyboard a11y;
  smaller popovers (template/date/link pickers) still anchored on phone; MatrixView keeps
  2x2 quadrants; iOS keyboard-vs-bottom-sheet untested; SearchRailButton relies on
  Tailwind utility ordering; safe-area notch padding needs device tuning.
- Older TODOs: Entra client-secret auto-rotation, custom Cognito *login* domain.

## Project labels + make-lead + test-exit-code fix (2026-07-25) — DEPLOYED
PR #7 merged (main 2ef424b); deployed as `flowtick:2ef424b`, migration 0005 applied.
Verified live in the served bundle: "Unlabeled", "Manage labels", "Make lead", "All tasks".

- **Project labels (epic-style)**: `project_labels` table + nullable `tasks.project_label_id`
  (ON DELETE SET NULL — deleting a label never deletes tasks). ONE label per task, so the
  label views + Unlabeled partition a project exactly. Personal `tags` are UNCHANGED and
  still owner-scoped/absent from project UI — labels are a separate, shared concept.
  Permission `project.labels.manage` = { member:false, project_admin: lead, global_admin:true };
  ASSIGNING a label to a task uses the existing canEditTask. UI: label switcher above
  board/backlog (All tasks · <label> · Unlabeled) filtering within the selected sprint —
  the "board per label" UX as a filter over one board; label manager dialog; picker in the
  task panel; colored chip on cards.
- **Make lead**: ProjectMembersDialog can now promote a non-lead member (API already
  supported PATCH /projects/:id { leadUserId }; only the UI was missing).
- **🔴 vitest exit codes were lying — CI was green on red.** apps/api + packages/db boot an
  embedded Postgres via vitest globalSetup; its teardown clobbered the exit code, so a
  FAILING suite exited 0 at package AND root level. Proven with a canary (skip stop() and
  the same run exits 1); packages/shared unaffected. Fixed by `scripts/vitest-guard.mjs`
  (re-derives the result from vitest's own summary). KEEP THAT WRAPPER.

### SmartPond seed — PENDING USER
`scripts/seed-smartpond-labels.ts` (local) and a prod SQL file were prepared: 4 labels
(PRODUCT DEVELOPMENT 17, SUR VEJO PROJECT PREP for Big Pond 4, SUR VEJO PROJECT 15,
LOGISTICS 1 = 37 tasks), description/assignee/dueAt intentionally EMPTY. Verified locally
and dry-run against prod-shaped SQL (created 4 labels/37 tasks, then ROLLBACK). Prod RDS is
private → run the SQL from the CloudShell VPC environment. Aborts if SmartPond exists.

### Aashish domain change (answered, no action needed)
FlowTick keys users by Cognito subject, and `upsertUserFromClaims` overwrites email AND
displayName from the token on EVERY login. So a pureli.com→pcmtech.com rename in the same
Entra tenant needs NO FlowTick change — it self-updates at next login. Do NOT rename him in
FlowTick's UI (it would be reverted); change the display name in Entra instead.
