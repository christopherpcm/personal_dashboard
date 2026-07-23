# Email Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add email as a third notification delivery channel (alongside in-app + Web Push), covering six events, sent via Amazon SES, with per-user preferences and unsubscribe.

**Architecture:** An `emailService.ts` mirrors the existing env-gated, test-seamed `pushService.ts`. Every notification event writes an in-app notification row + publishes SSE (as today), then dispatches to push and/or email per the recipient's `users.prefs.email` toggles. Six events: reminder + digest (exist, add email), assigned-to-you, @mention-in-comment, added-to-a-project, workspace-invite (email-only).

**Tech Stack:** hono, Drizzle, `@aws-sdk/client-sesv2` (new runtime dep), Zod, existing `insertNotification`/`publishEvent`/`withAdvisoryLock` infra.

## Global Constraints

- SES uses `@aws-sdk/client-sesv2` at runtime — a DELIBERATE, documented exception to CLAUDE.md's "no AWS SDKs at runtime"; the exception must be recorded in CLAUDE.md (Task 8). No other AWS runtime calls.
- Email is env-gated: missing `SES_REGION`/`EMAIL_FROM` → email silently disabled (no-op), exactly like push when VAPID is unset. Never throw from a send.
- All DB access through repo layers; every notification still writes a row + publishes SSE `notification.created`.
- Reuse the existing `dispatched_at` idempotency pattern; a send failure is logged, never thrown.
- Zod-validate every payload; check `pnpm typecheck` EXIT CODE (never grep for "Done").
- Workspace-invite email ignores per-user toggles (transactional). All other emails respect `users.prefs.email` + the per-event toggle. Every email has an unsubscribe/manage link (CAN-SPAM).

---

### Task 1: Channel enum + email preferences + notification-type constants

**Files:**
- Modify: `packages/db/src/schema.ts` — add `'email'` to `reminderChannelEnum`.
- Create migration: `packages/db/drizzle/0004_*.sql` via `pnpm --filter @flowtick/db generate`.
- Modify: `packages/shared/src/notify.ts` — add `EmailPrefs` type, `DEFAULT_EMAIL_PREFS`, `normalizeEmailPrefs(prefs: unknown): EmailPrefs`, and `NOTIFICATION_TYPES` string constants (`reminder`, `digest`, `assigned`, `mention`, `project_added`, `invite`).
- Test: `packages/shared/src/notify.test.ts` (or the existing shared test file for notify) — `normalizeEmailPrefs` defaults + partial merge.

**Produces:** `reminderChannelEnum` now includes `'email'`; `EmailPrefs = { enabled, reminders, digest, assignments, mentions, projectAdds }` all boolean; `normalizeEmailPrefs` (defaults every field true); `NOTIFICATION_TYPES` constants.

- [ ] Write failing test for `normalizeEmailPrefs({})` → all true, and partial `{ digest: false }` → digest false, rest true.
- [ ] Add `'email'` to `reminderChannelEnum` in schema.ts; add the enum member.
- [ ] Add `EmailPrefs`/`DEFAULT_EMAIL_PREFS`/`normalizeEmailPrefs`/`NOTIFICATION_TYPES` to `packages/shared/src/notify.ts`.
- [ ] `pnpm --filter @flowtick/db generate` → open the new `0004_*.sql`, confirm it only ALTERs the enum (additive).
- [ ] `pnpm --filter @flowtick/shared test` green; `pnpm --filter @flowtick/db typecheck` + `--filter @flowtick/shared typecheck` EXIT 0.
- [ ] Commit: `feat(notify): add email channel enum + email preferences`

---

### Task 2: emailService + templates (SES via AWS SDK, env-gated, mock-seamed)

**Files:**
- Create: `apps/api/src/notify/emailService.ts` (mirror `apps/api/src/notify/pushService.ts`).
- Create: `apps/api/src/notify/emailTemplates.ts` (one render fn per event + shared header/footer; returns `{ subject, html, text }`).
- Modify: `apps/api/package.json` — add `@aws-sdk/client-sesv2` dependency; run `pnpm install`.
- Modify: `apps/api/src/env.ts` — read `SES_REGION`, `EMAIL_FROM`, `EMAIL_REPLY_TO`.
- Test: `apps/api/test/emailService.test.ts` (mirror the pushService test style with a mock `send`).

**Consumes:** `normalizeEmailPrefs`, `EmailPrefs` (Task 1); `users.email`/`users.prefs` via a small read in the service.

**Produces:**
- `configureEmailService({ region?, fromAddress?, replyTo?, send? }): void` — missing region/from → disabled; `send` is the test seam `(msg: { to, subject, html, text }) => Promise<unknown>`.
- `resetEmailService(): void`, `isEmailEnabled(): boolean`.
- `sendEmailToUser(db, userId, message: { subject, html, text, category: keyof EmailPrefs | 'invite' }): Promise<boolean>` — looks up the user's email + prefs; sends only if enabled AND the category toggle is on (category `'invite'` always sends); never throws; returns whether it sent.
- `sendEmailToAddress(email, message): Promise<boolean>` — for the invite (recipient has no user row yet).
- Template render fns in emailTemplates.ts: `renderReminderEmail`, `renderDigestEmail`, `renderAssignedEmail`, `renderMentionEmail`, `renderProjectAddedEmail`, `renderInviteEmail` — each `(data) => { subject, html, text }`, html inline-CSS, includes `${APP_URL}` deep link + unsubscribe footer (except invite, which has an accept link).

- [ ] Write failing tests: disabled when unconfigured (`sendEmailToUser` returns false, mock `send` not called); respects category toggle off; calls `send` with rendered subject when on; swallows a throwing `send` (returns false, no throw).
- [ ] Add `@aws-sdk/client-sesv2` to apps/api/package.json; `pnpm install`.
- [ ] Implement emailService.ts (real `send` builds a `SESv2Client` + `SendEmailCommand` from `SES_REGION`/`EMAIL_FROM`; mock seam bypasses it).
- [ ] Implement emailTemplates.ts render fns (shared header/footer partial; plain-text alternative for each).
- [ ] Read env in env.ts.
- [ ] `cd apps/api && pnpm exec vitest run test/emailService.test.ts` green; api typecheck EXIT 0.
- [ ] Commit: `feat(notify): SES-backed email service + templates`

---

### Task 3: Unsubscribe / manage-notifications token endpoint

**Files:**
- Create: `packages/db/src/notify/emailPrefsRepo.ts` — `getEmailPrefs(db, userId)`, `setEmailPref(db, userId, key, value)` (merges into `users.prefs.email`); re-export from `packages/db/src/notify/index.ts`.
- Create: `apps/api/src/notify/unsubscribeToken.ts` — `signUnsubscribeToken(userId, category)` + `verifyUnsubscribeToken(token)` (HMAC over `UNSUBSCRIBE_SECRET` env, or reuse an existing app secret; no DB session needed).
- Modify: `apps/api/src/routes/notify/index.ts` (+ a small route file) — `GET /v1/notify/unsubscribe?token=...` (public, no auth) → flips that category off, returns a tiny confirmation HTML page.
- Modify: `apps/api/src/env.ts` — `UNSUBSCRIBE_SECRET`.
- Test: `apps/api/test/unsubscribe.test.ts`.

**Consumes:** `EmailPrefs` keys (Task 1); email footer links call `signUnsubscribeToken` (Task 2 templates should import it — note this cross-dependency: Task 2 templates take the unsubscribe URL as a param so Task 3 can supply it without a cycle).

**Produces:** `signUnsubscribeToken`/`verifyUnsubscribeToken`; `emailPrefsRepo` helpers; the public unsubscribe route.

- [ ] Write failing tests: valid token flips the pref off (verify via `getEmailPrefs`); tampered/expired token → 400, no change.
- [ ] Implement emailPrefsRepo + re-export.
- [ ] Implement token sign/verify + the public route + env.
- [ ] Retrofit Task 2 templates to accept/embed the unsubscribe URL (build it as `${APP_URL}/v1/notify/unsubscribe?token=...`).
- [ ] `cd apps/api && pnpm exec vitest run test/unsubscribe.test.ts` green; api typecheck EXIT 0.
- [ ] Commit: `feat(notify): unsubscribe token endpoint + email prefs repo`

---

### Task 4: Wire email into reminder dispatch + daily digest

**Files:**
- Modify: `apps/api/src/jobs/notifyJobs.ts` — in `runReminderDispatch` and `runDailyDigest`, after the existing `sendPushToUser`, also call `sendEmailToUser` (category `reminders` / `digest`) with a rendered template.
- Modify: `startNotifyJobs` — call `configureEmailService({ region: env.SES_REGION, fromAddress: env.EMAIL_FROM, replyTo: env.EMAIL_REPLY_TO })` next to `configurePushService`.
- Test: extend `apps/api/test/` notify job tests (mirror existing push assertions with a mock email `send`).

**Consumes:** `sendEmailToUser`, `configureEmailService`, render fns (Tasks 2–3).

- [ ] Write failing test: a due reminder with an email-enabled user triggers the mock email `send`; a user with `reminders:false` does not.
- [ ] Wire `configureEmailService` into `startNotifyJobs`.
- [ ] Add the `sendEmailToUser` calls in both jobs (reminder → `renderReminderEmail`, digest → `renderDigestEmail`).
- [ ] Tests green; api typecheck EXIT 0.
- [ ] Commit: `feat(notify): email delivery for reminders + daily digest`

---

### Task 5: New event — assigned to you

**Files:**
- Modify: `apps/api/src/routes/projects/board.ts` — the assign route (`POST /projects/:id/tasks/:taskId/assign`): after assignment, if the new assignee ≠ the actor, `insertNotification({ type: 'assigned', ... })` + `publishEvent` + `sendPushToUser` + `sendEmailToUser(category: 'assignments')` with `renderAssignedEmail`.
- Test: `apps/api/test/` — assigning to another user creates an `assigned` notification + triggers mock email; self-assign does not.

**Consumes:** `insertNotification`, `sendEmailToUser`, `renderAssignedEmail`.

- [ ] Failing test (assign-to-other notifies + emails; self-assign silent).
- [ ] Implement in the assign route.
- [ ] Tests green; typecheck EXIT 0.
- [ ] Commit: `feat(notify): notify + email on task assignment`

---

### Task 6: New event — @mention in a comment

**Files:**
- Modify: `apps/api/src/routes/projects/collab.ts` — on comment create, parse `@`-mentions against project members, and for each mentioned member (≠ author) `insertNotification({ type: 'mention', ... })` + push + `sendEmailToUser(category: 'mentions')` with `renderMentionEmail`.
- Test: `apps/api/test/` — a comment mentioning a member notifies + emails them; mentioning a non-member or the author is a no-op.

**Consumes:** `insertNotification`, `sendEmailToUser`, `renderMentionEmail`. (Match the mention-parsing the comment UI already uses; if none exists server-side, parse `@displayName`/`@email` against the project member list.)

- [ ] Failing test (mention notifies member; non-member/self no-op).
- [ ] Implement mention parse + notify in the comment-create path.
- [ ] Tests green; typecheck EXIT 0.
- [ ] Commit: `feat(notify): notify + email on @mention in comment`

---

### Task 7: New event — added to a project

**Files:**
- Modify: `apps/api/src/routes/projects/projects.ts` — the add-member route: on adding a member (≠ actor), `insertNotification({ type: 'project_added', ... })` + push + `sendEmailToUser(category: 'projectAdds')` with `renderProjectAddedEmail`.
- Test: `apps/api/test/` — adding a member notifies + emails them.

**Consumes:** `insertNotification`, `sendEmailToUser`, `renderProjectAddedEmail`.

- [ ] Failing test (add-member notifies the added user).
- [ ] Implement in the add-member route.
- [ ] Tests green; typecheck EXIT 0.
- [ ] Commit: `feat(notify): notify + email on project member add`

---

### Task 8: New event — workspace invite email (email-only) + CLAUDE.md exception note

**Files:**
- Modify: `apps/api/src/routes/workspaceAdmin.ts` — on invite create, `sendEmailToAddress(invite.email, renderInviteEmail(...))` (email-only; recipient has no user row; ignores toggles).
- Modify: `CLAUDE.md` — record the `@aws-sdk/client-sesv2` runtime exception under the conventions/deploy notes.
- Test: `apps/api/test/` — creating an invite triggers the mock email `send` to the invited address.

**Consumes:** `sendEmailToAddress`, `renderInviteEmail`.

- [ ] Failing test (invite create → mock email to the invitee address).
- [ ] Implement in the invite route.
- [ ] Note the AWS-SDK exception in CLAUDE.md.
- [ ] Tests green; typecheck EXIT 0.
- [ ] Commit: `feat(notify): email workspace invites; document SES SDK exception`

---

### Task 9: Settings UI — "Email notifications" section

**Files:**
- Modify: `apps/web/src/features/settings/SettingsPage.tsx` — mount a new section.
- Create: `apps/web/src/features/settings/EmailNotificationsSettings.tsx` — toggle switches for `enabled` (master) + `reminders`/`digest`/`assignments`/`mentions`/`projectAdds`, reading/writing `users.prefs.email` via the existing prefs PATCH (`PATCH /v1/me/prefs`, already used by auto-schedule settings — mirror `AutoScheduleSettings.tsx`).
- Modify: `apps/web/src/data/*` if a prefs type needs the `email` shape.
- Test: none (no web unit suite); verify via `pnpm --filter web typecheck` + `build`.

**Consumes:** the `PATCH /v1/me/prefs` shallow-merge endpoint (exists); `EmailPrefs` shape.

- [ ] Build `EmailNotificationsSettings.tsx` mirroring `AutoScheduleSettings.tsx` (same switch component, same mutation hook).
- [ ] Mount it in SettingsPage.tsx (one import + one line).
- [ ] `pnpm --filter web typecheck` EXIT 0; `pnpm --filter web build` succeeds.
- [ ] Commit: `feat(web): email notification preferences in Settings`

---

### Task 10: Full verification + env docs

**Files:**
- Modify: `deploy/.env.prod.example` — add `SES_REGION`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `UNSUBSCRIBE_SECRET` (blank, with comments).
- Modify: `RESUME.md` — record the feature milestone + the pending Workstream B (SES/domain infra).

- [ ] `pnpm typecheck` (all 4 pkgs) EXIT 0; `pnpm lint` EXIT 0; `pnpm test` EXIT 0; `pnpm build` EXIT 0.
- [ ] Add the new env vars to `.env.prod.example` with comments.
- [ ] Update RESUME.md.
- [ ] Commit: `chore(notify): env docs + resume note for email notifications`

---

## Self-review notes
- Spec coverage: all six events (Tasks 4–8), email service (2), prefs (1/9), unsubscribe (3), SES-via-SDK exception (2/8), templates (2), idempotency (reuses existing dispatch claim), out-of-scope items (bounces) not tasked — matches spec. ✅
- Cross-dependency called out: Task 2 templates take the unsubscribe URL as a param; Task 3 supplies the signer — no import cycle. ✅
- Batching for execution: [Task 1] → [Tasks 2+3 email core] → [Tasks 4+5+6+7+8 event wiring, one agent, commit per task] → [Tasks 9+10 UI+verify].
