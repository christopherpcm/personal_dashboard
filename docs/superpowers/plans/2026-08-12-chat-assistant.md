# Read-Only Chat Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development.
> Executed in phase batches, commit-per-task, gates per phase. **Phase 0 is a
> hard stop — do not start Phase 1 until the user has confirmed the context
> scope option in `docs/superpowers/specs/2026-08-12-chat-assistant-design.md`
> ("Context scope options").**

**Goal:** A read-only, Claude-powered chat sidebar panel that answers
questions about the signed-in user's tasks/projects, using only FlowTick's
existing scoped-read repo functions for context — no new write paths, no new
permission logic, dormant until `ANTHROPIC_API_KEY` is set.

**Architecture:** New `apps/api/src/assistant/` module (context builder +
Anthropic SDK call), two new routes (`GET /v1/assistant/status`,
`POST /v1/assistant/chat`, the latter streaming a bespoke SSE-shaped response
body — not the existing `/v1/events` hub), a new
`apps/web/src/features/assistant/` panel mounted from `IconRail.tsx`'s bottom
cluster. Env-gated exactly like calendar sync / VAPID push.

**Tech Stack:** `@anthropic-ai/sdk` (new dependency, TypeScript, `claude-opus-5`,
streaming), hono (`hono/streaming`), Zod, React 18 + Tailwind + TanStack Query.

## Global Constraints

- **No tool use, ever, in v1** — the assistant only ever sees a system prompt
  + serialized context + conversation history. No path from a chat message to
  a create/update/delete repo call. `[DECISION]`, design doc.
- **Reuse, don't reinvent, visibility**: `taskRepo.view`/`sidebarCounts`
  (`packages/db/src/tasks/taskRepo.ts`) are safe to call directly with the
  caller's `TaskScope`. `projectsScope.tasks.forProject` /
  `.labels.forProject` (`packages/db/src/projectsDb.ts`) do **not**
  self-enforce project membership — every call site MUST run the same
  membership check `loadProject` does
  (`apps/api/src/routes/projects/context.ts`:
  `scope.members.isMember(project.id, userId)` +
  `can(role, 'project.view', resource())`) before calling them. This is the
  single most important correctness constraint in this plan — a missed gate
  here is a cross-project data leak into another user's chat context.
- **No new DB schema.** Conversation history lives in frontend component
  state only, resent each turn. Do not add a `conversations`/`messages`
  table for v1.
- **Zod-validate the chat request body**; errors use `{error:{code,message}}`
  on every non-2xx response, matching every other route.
- **Don't touch merge-hotspot files except one-import-one-line**:
  `apps/api/src/app.ts` (mount the two new routes inside the existing
  authenticated `v1` sub-router, alongside the other `v1.route('/', ...)`
  calls — NOT in the pre-auth block with `/v1/events`), `IconRail.tsx` (one
  import + one JSX line in the bottom cluster).
- **`ANTHROPIC_API_KEY`** follows the exact `calendarCreds`/`ses` pattern in
  `apps/api/src/env.ts` — optional field on `ApiEnv`, present only when set,
  documented in `.env.example` in its own `--- Chat assistant ---` section.
- Check `pnpm typecheck` / `lint` / `test` / `build` EXIT CODES (never grep
  "Done").

---

## Phase 0 — Scope decision (blocking; no code)

- [x] **CONFIRMED 2026-08-12: Option B** — current open project (board +
      backlog + labels, membership-gated) plus the user's own assigned work
      (today/next7/mywork views + sidebar counts).
- [ ] Frontend identifies "current project" from whatever route/URL state the
      project page already exposes — no new state needed, confirm the exact
      field during Task 2.2.

---

## Phase 1 — Backend

### Task 1.1: Env var + dependency
**Files:** `apps/api/src/env.ts`, `apps/api/package.json`, `.env.example`,
`deploy/.env.prod.example`
- [ ] Add `@anthropic-ai/sdk` to `apps/api/package.json` (`pnpm --filter @flowtick/api add @anthropic-ai/sdk`).
- [ ] `env.ts`: add `anthropicApiKey?: string` to `ApiEnv`, populated only when
      `env.ANTHROPIC_API_KEY` is set (mirror the `ses`/`unsubscribeSecret`
      spread pattern at `env.ts:161-163` — do not throw if unset, this is a
      dormant feature).
- [ ] `.env.example`: new `--- Chat assistant (Claude) ---` section,
      `ANTHROPIC_API_KEY=`, comment: "Dormant until set — chat panel shows a
      not-configured hint. Get a key at platform.claude.com." Mirror the
      VAPID/calendar comment style exactly.
- [ ] `deploy/.env.prod.example`: same var, comment noting it should be
      pushed to Secrets Manager like the other secrets, not left plaintext
      (match `TOKEN_ENCRYPTION_KEY`'s recent precedent).
- [ ] `pnpm --filter @flowtick/api typecheck` EXIT 0. Commit:
      `chore(api): ANTHROPIC_API_KEY dormant-feature env wiring`

### Task 1.2: Context builder
**Files:** create `apps/api/src/assistant/context.ts`
- [ ] `buildAssistantContext(deps, c, opts)` — per the CONFIRMED Phase 0
      scope option:
      - Always: `taskRepo(deps.db, scope).view('mywork', {tz})` +
        `.sidebarCounts({tz})` where `scope = {workspaceId, userId, role}`
        from the authenticated request context (same construction as
        `apps/api/src/routes/tasks.ts:31`).
      - If Option B/C: for each relevant `projectId`, replicate
        `loadProject`'s gate — `scope.members.isMember(projectId, userId)`
        then `can(role, 'project.view', {isProjectMember, isProjectLead})` —
        BEFORE calling `projectsScope(deps.db, workspaceId).tasks.forProject(projectId, null)`
        and `.labels.forProject(projectId)`. Skip (don't error) a project the
        caller isn't a member of rather than 403ing the whole chat request.
      - If Option C: source the project id list from
        `projectsScope.projects.forUser(userId)` (or `.all()` for
        `global_admin`, matching `apps/api/src/routes/projects/projects.ts:39`).
- [ ] Serialize to a compact text block (task title/status/due/assignee,
      project/label names) — no raw UUIDs unless needed for the model to
      cross-reference within the same block.
- [ ] Unit test: a project the caller is NOT a member of never appears in the
      output, even when it exists in the same workspace. This is the load-bearing
      test for the Global Constraints item above.
- [ ] `pnpm --filter @flowtick/api typecheck` EXIT 0. Commit:
      `feat(api): assistant context builder (read-only, scoped)`

### Task 1.3: Routes
**Files:** create `apps/api/src/routes/assistant.ts`; `apps/api/src/app.ts`
(one-line mount, twice — status + chat)
- [ ] Zod: `assistantChatInput = { messages: z.array(z.object({ role: z.enum(['user','assistant']), content: z.string().min(1).max(4000) })).min(1).max(50) }` (+ whatever Phase 0 adds for Option B, e.g. `projectId: z.uuid().optional()`).
- [ ] `GET /v1/assistant/status` → `{ configured: !!deps.anthropicApiKey }`.
- [ ] `POST /v1/assistant/chat` → if `!deps.anthropicApiKey`, throw
      `ApiError(404, 'not_found', 'Chat assistant is not configured')`
      (mirror `calendarSync/index.ts`'s unconfigured-provider 404). Otherwise:
      build context (Task 1.2), construct the Anthropic client
      (`new Anthropic({apiKey: deps.anthropicApiKey})`), call
      `client.messages.stream({model: 'claude-opus-5', max_tokens: 4096, system: [...context, cache_control], messages})`,
      and pipe text deltas to the client via `hono/streaming`'s `stream()`
      helper as `data: {"delta": "..."}\n\n` chunks, `data: [DONE]\n\n` at
      the end. On an Anthropic SDK error mid-stream, write one
      `data: {"error": "..."}\n\n` chunk and end the stream (headers are
      already committed — cannot fall back to a JSON error response).
- [ ] Mount both routes inside the existing authenticated `v1` sub-router in
      `app.ts` (alongside the other `v1.route('/', ...)` calls at
      `app.ts:150-160`) — normal Bearer + `workspaceGate`, no ticket auth, no
      relation to `eventStreamRoute`/`eventTicketRoutes`.
- [ ] Tests in `apps/api/test/assistant.test.ts`: status reflects env
      presence; chat 404s when unconfigured; Zod rejects malformed body;
      mock the Anthropic client (no real API calls in CI).
- [ ] `cd apps/api && pnpm exec vitest run test/assistant.test.ts` green;
      `pnpm --filter @flowtick/api typecheck` EXIT 0. Commit:
      `feat(api): assistant chat + status routes (streaming, read-only)`

**Phase 1 gate:** `pnpm typecheck && pnpm lint && pnpm test` EXIT 0.

---

## Phase 2 — Frontend

### Task 2.1: Data layer
**Files:** create `apps/web/src/features/assistant/api.ts`, `hooks.ts`, `types.ts`
- [ ] `types.ts`: `ChatMessage { role: 'user'|'assistant'; content: string }`.
- [ ] `api.ts`: `getAssistantStatus()` → `GET /v1/assistant/status`;
      `streamAssistantChat(messages, {signal, onDelta})` — `fetch` +
      `response.body.getReader()`, parsing the `data: {...}\n\n` chunks
      described in the design doc, calling `onDelta(text)` per chunk. This is
      new client-side plumbing (no existing incremental-fetch-consumption
      code to reuse — confirmed during research; distinct from the
      `connectEvents`/`EventSource` SSE wrapper used for the domain-event
      hub, which is pub/sub not request/response).
- [ ] `hooks.ts`: `useAssistantStatus()` (`useQuery(['assistant','status'])`,
      `refetchInterval` not needed — status only changes on redeploy).
- [ ] `pnpm --filter web typecheck` EXIT 0. Commit:
      `feat(web): assistant data layer (status query, streaming chat client)`

### Task 2.2: Panel + rail button
**Files:** create `apps/web/src/features/assistant/AssistantPanel.tsx`,
`AssistantRailButton.tsx`; modify `apps/web/src/components/rail/IconRail.tsx`
(one import + one JSX line)
- [ ] `AssistantRailButton`: icon button opening `AssistantPanel`, mirroring
      `NotificationsBell`'s open/close `useState` + desktop-popover /
      phone-`Sheet` dual render (`NotificationsBell.tsx` lines 96-193 as the
      structural template).
- [ ] `AssistantPanel`: on open, `useAssistantStatus()`. If
      `configured === false`, render the not-configured hint (plain text,
      matching `PushToggle`'s hint voice) and a disabled input. If
      `configured === true`, render the transcript (local `useState<ChatMessage[]>`,
      not a TanStack Query cache entry — see design doc "no persistence") +
      an input that calls `streamAssistantChat`, appending deltas to the
      in-progress assistant message as they arrive.
- [ ] `IconRail.tsx`: one new import (`AssistantRailButton`), one new JSX
      line in the bottom cluster (after `NotificationsBell` or
      `HelpRailButton`) — no `TOP_ITEMS` change, no `activeId` branch.
- [ ] `pnpm --filter web typecheck` + `build` EXIT 0. Commit:
      `feat(web): assistant sidebar panel + rail entry point`

**Phase 2 gate:** `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all EXIT 0.

---

## Phase 3 — Manual verification (per CLAUDE.md's verification pattern)
- [ ] Boot an isolated stack (embedded PG + API on random port,
      `WEB_DIST_DIR=apps/web/dist`) with `ANTHROPIC_API_KEY` unset — confirm
      the rail button renders, panel shows the not-configured hint, input
      disabled, `POST /v1/assistant/chat` 404s.
- [ ] Same stack with a real (or test) `ANTHROPIC_API_KEY` set — confirm a
      question about the signed-in user's own tasks gets a sensible streamed
      answer, and (if Option B/C) a question referencing a project the user
      is NOT a member of gets no leaked data.
- [ ] Never kill a dev stack already running on 8787/5433.

## Self-review
- Spec coverage: env var + dependency (1.1), context builder + membership
  gate (1.2), routes + streaming (1.3), data layer (2.1), panel + rail (2.2),
  manual verification (3). Scope decision (Phase 0) blocks everything else.
- Names consistent: `buildAssistantContext` / `assistantChatInput` /
  `AssistantPanel` / `AssistantRailButton` / `streamAssistantChat` /
  `useAssistantStatus` / `ANTHROPIC_API_KEY`.
- Batching: Phase 0 = the user, synchronously, before any agent runs. Phase 1
  = one agent. Phase 2 = one agent, after Phase 1's gate is green. Phase 3 =
  the user (or an agent with a browser) after Phase 2's gate is green.
