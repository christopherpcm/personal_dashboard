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

Repo is LOCAL-ONLY (no remote) — user pushes to their own GitHub themselves; never push.
