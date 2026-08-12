# Read-only chat assistant (Claude-powered)

## Problem

Users currently have no way to ask natural-language questions about their own
tasks and projects ("what's overdue on SmartPond?", "what did I finish this
week?") without navigating Board/Backlog/My Work themselves. We want a sidebar
chat panel, backed by the Claude API, that answers questions using FlowTick's
existing data — **read-only, no task/project mutations of any kind**. Because
it never writes, it needs no new permission logic: it only needs to reuse
whatever reads a signed-in user is already allowed to make.

FlowTick has no LLM integration today and no streaming-response pattern for a
single request/response pair — the only existing "stream" is the workspace-wide
SSE pub/sub channel (`/v1/events`, ticket-authenticated, Postgres
LISTEN/NOTIFY fan-out). That channel is architecturally a poor fit for
streaming one user's chat completion back to them (see API section).

## Decisions

- **Read-only, enforced by construction, not by a new permission check.** The
  assistant route never calls a create/update/delete repo function and is
  never given a tool the model could invoke to mutate data — there is no
  Claude "tool use" in v1 at all, just a system prompt + injected context +
  the user's question. `[DECISION]` — this is why no `packages/shared/src/permissions.ts`
  changes are needed: `can()` already governs every write path, and this
  feature adds none.
- **Reuse existing repo/route-level reads verbatim** — do not write a new
  bespoke query. Per the audit below, the safe reuse boundary differs by data
  source:
  - `taskRepo.view()` / `taskRepo.sidebarCounts()`
    (`packages/db/src/tasks/taskRepo.ts`) fully self-enforce visibility from a
    `TaskScope { workspaceId, userId, role }` — safe to call directly with the
    authenticated caller's scope.
  - `projectsScope(db, workspaceId).tasks.forProject()` and
    `.labels.forProject()` (`packages/db/src/projectsDb.ts`) do **not** check
    project membership themselves — that gate lives in
    `loadProject`/`can(role, 'project.view', …)`
    (`apps/api/src/routes/projects/context.ts`). The assistant's context
    builder must run the same membership check before calling these, exactly
    as `board.ts`/`labels.ts` already do — never call `forProject` with just a
    `projectId` and no membership check.
  - `projectsScope.projects.forUser(userId)` / `.all()` already branch on role
    the same way the `GET /v1/projects` route does — safe to call directly.
- **No new DB schema for v1.** Conversation history is **not persisted
  server-side** — the frontend holds the running message list (component
  state, cleared on panel close/page reload) and resends it each turn. This
  keeps the feature additive: no migration, no new table, nothing to garbage
  collect, nothing that needs its own visibility rule. If cross-session
  chat history becomes a real ask later, that's a separate, explicit follow-up
  (own migration, own retention/visibility decision) — not bundled into v1.
- **Dormant until configured, exactly like calendar sync / VAPID push** —
  `ANTHROPIC_API_KEY` unset ⇒ the feature is fully absent: the rail button
  still renders (so the entry point isn't a mystery) but opens a panel
  showing a "not configured" hint instead of a chat input, and the chat route
  404s server-side the same way an unconfigured calendar-connect route does.
- **A new, dedicated streaming endpoint — not the existing SSE hub.**
  `/v1/events` is a long-lived, multiplexed, many-subscriber broadcast channel
  (ticket auth, `last=` resume, ring-buffer replay) built for fan-out of
  domain events to every open tab in a workspace. A chat reply is the
  opposite shape: one request, one client, one response, no replay semantics,
  no other viewer ever needs it. Reusing the hub would mean piping
  token-by-token chat output through Postgres LISTEN/NOTIFY and the ring
  buffer for no benefit — more moving parts, not fewer. `[DECISION]`: the chat
  route streams its own response body directly (`hono/streaming`'s
  `stream`/`streamSSE` helper) under the **normal authenticated `v1` router**
  (Bearer token, `workspaceGate` — no ticket, no `/v1/events` involvement).
- **Model:** `claude-opus-5` via the official `@anthropic-ai/sdk` (per the
  claude-api skill's language/task guidance — TypeScript backend, chat-UI /
  real-time response display). Default to streaming (`client.messages.stream`)
  with adaptive thinking left at its default (no `thinking` override needed
  for a Q&A assistant); this also sidesteps SDK HTTP-timeout risk on longer
  answers. No tool use, no code execution, no MCP — the model only ever sees
  a system prompt plus the serialized context block plus the conversation so
  far.
- **Scope of what the assistant can see per conversation is an OPEN DECISION
  — see "Context scope options" below.** Everything else in this doc is
  written to work under any of the three options; only the context-builder
  function's shape changes.

## Data model

**None.** No new tables, no new columns, no migration. The only "state" this
feature introduces is:
- One new env var (`ANTHROPIC_API_KEY`), read at boot like every other
  dormant-feature credential in `apps/api/src/env.ts`.
- In-memory-only conversation history, held by the browser tab for the
  lifetime of the panel session (not persisted to `localStorage`, not sent
  anywhere but this endpoint).

If we later decide to persist chat transcripts (e.g. "what did the assistant
tell me yesterday"), that is a new, explicitly-scoped follow-up with its own
spec — flagging it here so it isn't assumed to already be covered.

## API

- `GET /v1/assistant/status` — `{ configured: boolean }`. Mirrors
  `providerConfigStatus()` / `GET /v1/calendar-sync/status` and
  `GET /v1/push/vapid-public-key`: a cheap authenticated check the frontend
  polls once on panel open to decide whether to render the chat input or the
  "not configured" hint. No permission beyond normal auth — every
  authenticated workspace member may see whether the feature is turned on.
- `POST /v1/assistant/chat` — body Zod-validated
  `{ messages: {role: 'user'|'assistant', content: string}[] }` (plus
  whatever the confirmed scope option needs — e.g. `projectId` for the
  "current project" option). Requires normal Bearer auth + `workspaceGate`,
  same as every other `v1` route (mounted inside the existing `v1` sub-router
  in `apps/api/src/app.ts`, **not** in the pre-auth block with `/v1/events`).
  Server builds the context block (see "Context builder" below), assembles
  the Claude request, and streams the reply back as `text/event-stream`
  chunks (`data: {"delta": "..."}\n\n` per token, final `data: [DONE]\n\n`) —
  a bespoke, minimal SSE shape for this one response, unrelated to the
  workspace event hub's event types/ticket auth. If `ANTHROPIC_API_KEY` is
  unset, the route 404s (`{error:{code:'not_found', message:'...'}}`) exactly
  like the calendar-sync connect route does when a provider isn't configured.
- Errors use the standard envelope on every non-2xx response, same as
  everywhere else in the API; a mid-stream Anthropic API error (rate limit,
  5xx) is sent as one final `data: {"error": "..."}\n\n` chunk rather than
  a raw HTTP error, since headers are already committed once streaming starts.

### Context builder (server-side, not a new access-control layer)

A single function, e.g. `buildAssistantContext(deps, c, scopeOptions)` in a
new `apps/api/src/assistant/context.ts`, that:
1. Reads `workspaceId`/`userId`/`role` off the authenticated request context
   (same as every other route).
2. Calls into the existing repo functions per the confirmed scope option —
   see options below — applying `loadProject`'s membership gate wherever a
   specific project is in play.
3. Serializes the results (task titles, statuses, due dates, assignees,
   project/label names — ids only where needed for cross-referencing, no
   raw UUIDs dumped into the prompt for their own sake) into a compact text
   block for the system prompt.

This function is the *only* new "query-shaped" code the feature adds, and it
is explicitly a thin composition of existing repo/route logic — it does not
reimplement `visibility.ts`'s SQL conditions, `loadProject`'s membership
check, or `can()`.

## Context scope options (OPEN DECISION — confirm before implementation)

All three options are read-only and reuse the same underlying repo calls;
they differ only in **how much** of that data gets pulled into context per
message, which trades off assistant usefulness against per-message token
cost/latency and (modestly) against how much of a user's own data rides along
on every request to Anthropic.

| Option | What's included | Reuses | Tradeoffs |
|---|---|---|---|
| **A — My assigned work only** | The signed-in user's own task views: `taskRepo.view('mywork'/'today'/'next7')` + `sidebarCounts()`. No project-wide data. | `taskRepo.view` / `sidebarCounts` only (fully self-scoped, safest reuse) | Smallest context, cheapest/fastest. Can't answer "what's the team doing on X" or backlog/board questions — only "my stuff". |
| **B — Current open project (+ my work)** | Everything in A, plus one project's board/backlog (`projectsScope.tasks.forProject`, `.labels.forProject`) for whichever project the user has open in the UI, gated by `loadProject`'s membership check. | A's calls + `projectsScope.tasks.forProject` + `loadProject` gate | Answers most realistic questions ("what's blocked on this project", "who's assigned to the login bug") while bounding context to one project's task count. Requires the frontend to tell the backend which project is "current" (from the existing route/URL state) each request. |
| **C — Everything the user can already see workspace-wide** | A + B for every project the user is a member of (`projectsScope.projects.forUser(userId)`, then B's per-project calls for each). | All of the above, looped over `forUser`'s project list | Most useful/most "ChatGPT-like," but context size scales with workspace size — a user on 15 active projects sends a much larger, slower, pricier prompt on every message, and most of it is irrelevant to most questions. |

**Recommendation: Option B.** It answers the overwhelming majority of
realistic questions ("what's overdue on this project", "summarize my open
tasks") without the unbounded context growth of C, and it maps naturally onto
UI state FlowTick already has (the user is always either on a project page or
not). Option A is trivially cheap but noticeably less useful in a
project-management tool where most work happens inside a project. Option C
can be a later opt-in ("search across all my projects") built on the same
context builder rather than the v1 default.

**This is flagged as an explicit decision for the user to confirm before any
code is written — do not assume B and proceed.**

## UI

- **Rail entry point**: a new `AssistantRailButton` component, added to
  `apps/web/src/components/rail/IconRail.tsx`'s bottom cluster (alongside
  `NotificationsBell`, `ThemeToggleRailButton`, `SyncRailButton`,
  `HelpRailButton`) — one new import line + one new JSX line, matching the
  file's existing merge-hotspot-safe additive pattern. Not added to
  `TOP_ITEMS` (it's a popover, not a route) — no `App.tsx` change needed.
- **Panel component**: new `apps/web/src/features/assistant/AssistantPanel.tsx`,
  following `NotificationsBell`'s exact structural pattern — self-contained,
  desktop renders a `fixed`, `role="dialog"` popover anchored near the rail
  icon; phone renders the shared `<Sheet>` bottom-sheet primitive; both share
  one `content` fragment; local `useState` for open/closed; `useFocusTrap`.
- **"Not configured" hint**: on panel open, `useQuery(['assistant','status'])`
  → `GET /v1/assistant/status`. If `configured: false`, render a hint exactly
  in the `PushToggle`/`CalendarSyncSettings` voice, e.g. *"Chat assistant not
  configured on the server (set ANTHROPIC_API_KEY)."* — visible to everyone
  the way the calendar hint is admin-only is a UX choice, not a security
  boundary (the real gate is the 404 server-side); default to showing it to
  everyone for now unless the user wants it admin-gated. Input is disabled in
  this state, matching `PushToggle`'s `disabled` derivation pattern.
- **Chat transcript**: plain scrollable list of user/assistant turns, held in
  component state only (see Data model) — no query cache entry, no
  persistence. Streaming tokens append to the in-progress assistant message
  as `fetch` + `response.body.getReader()` chunks arrive (there is no existing
  incremental-fetch-consumption code in the repo to reuse here — this is
  genuinely new, small, client-side plumbing, distinct from the
  `connectEvents`/`EventSource` wrapper used for the domain-event hub).
- **If Option B or C is confirmed**: the panel needs to know the "current
  project" (Option B) from whatever route/URL state already identifies it —
  no new state needed, just read what the project page already has.

## Out of scope (v1)

- Any create/update/delete action the assistant could trigger (no tool use at
  all in v1 — this is a hard requirement, not just an implementation choice).
- Persisting chat transcripts server-side, or surfacing past conversations
  across page reloads/devices.
- Cross-workspace search, or any data outside the signed-in user's own
  workspace/membership.
- Web search, code execution, MCP, or any other Claude tool — the assistant's
  only input is the context builder's output plus the user's question.
- Rate limiting / per-user quota on Claude spend (worth a follow-up once
  usage patterns are known; not required to ship v1 safely since the feature
  is fully dormant without `ANTHROPIC_API_KEY`).
- Admin-only visibility of the "not configured" hint (default: visible to
  all; revisit if that reads as an accidental credential-hint leak).

## Testing

- `apps/api/test/`: new `assistant.test.ts` — `GET /status` reflects env
  presence/absence; `POST /chat` 404s when unconfigured; Zod validation
  rejects a malformed `messages` body; the context builder returns only
  workspace/membership-scoped data for a project the caller is NOT a member
  of (i.e. asserts the `loadProject`-equivalent gate is actually applied,
  not bypassed) — this is the one test that would catch the "call
  `forProject` without the membership check" mistake called out above.
- Mock the Anthropic SDK call in tests (no real API calls in CI) — assert the
  streamed envelope shape, not the model's actual output.
- Frontend: typecheck/lint/build; manual authenticated pass for the panel
  open/close, not-configured hint, and streaming render (Cognito blocks
  automated login, same caveat as other recent specs in this repo).
