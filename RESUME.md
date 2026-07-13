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
