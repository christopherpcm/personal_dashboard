# Project Labels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Executed in 2 phase batches, commit-per-task, gates per phase.

**Goal:** Shared, project-scoped labels (epic-style, one per task) with a board/backlog view switcher, plus a "Make lead" control so a global admin can change a project's lead from the UI.

**Architecture:** `project_labels` table + a nullable `tasks.projectLabelId` FK (exactly parallel to the existing `tasks.sprintId`). "A board per label" is implemented as a *filter switcher* over the existing board, not duplicated board entities.

**Tech Stack:** Drizzle/postgres.js, hono, Zod, React 18 + Tailwind + TanStack Query.

## Global Constraints
- **Do not touch personal `tags`** — they stay owner-scoped and absent from project UI (`[DECISION]`, CLAUDE.md).
- One label per task (nullable FK), `onDelete: 'set null'` — deleting a label must never delete tasks.
- Same-project invariant: a task's label must belong to the task's project. Guard app-side: missing label → 404 `notFound`, wrong project → 400 `invalid_request` (match `assertValidParent` in `packages/db/src/tasks/subtaskGuards.ts`).
- Permissions: managing labels = `project.labels.manage` `{ member: false, project_admin: lead, global_admin: true }`. Assigning a label to a task = existing `canEditTask`.
- All DB access through repo layers; every mutation publishes its SSE event; Zod-validate payloads; migrations strictly additive.
- Check `pnpm typecheck` / `lint` / `test` / `build` EXIT CODES (never grep "Done").

---

## Phase 1 — Backend

### Task 1.1: Schema + migration
**Files:** `packages/db/src/schema.ts`; generated `packages/db/drizzle/0005_*.sql`
- [ ] Add `projectLabels` table: `id` uuid pk defaultRandom; `workspaceId` uuid notNull FK→workspaces cascade; `projectId` uuid notNull FK→projects cascade; `name` text notNull; `color` text; `sortOrder` doublePrecision notNull default 0; `createdAt` timestamptz notNull defaultNow. Indexes: `uniqueIndex('project_labels_project_name_unique').on(projectId, name)`, `index('project_labels_project_idx').on(projectId)`.
- [ ] Add to `tasks`: `projectLabelId: uuid('project_label_id').references((): AnyPgColumn => projectLabels.id, { onDelete: 'set null' })` + `index('tasks_project_label_idx').on(t.projectLabelId)`. Place next to `sprintId`. NOTE: declare `projectLabels` BEFORE `tasks` or use the `AnyPgColumn` lazy ref like `tasks.parentTaskId` does.
- [ ] `pnpm --filter @flowtick/db generate` → open the new `0005_*.sql`, confirm it only CREATEs the table + ADDs the column/indexes (additive).
- [ ] `pnpm --filter @flowtick/db typecheck` EXIT 0. Commit: `feat(db): project_labels table + tasks.project_label_id`

### Task 1.2: Guard + repo
**Files:** create `packages/db/src/projects/labelGuards.ts` (or alongside the existing project repo — follow the file's local convention); modify `packages/db/src/projectsDb.ts`; re-export from the package index.
- [ ] `assertValidProjectLabel(db, labelId, projectId)`: label missing/deleted → `notFound('Project label')`; `label.projectId !== projectId` → `new DomainError(400, 'invalid_request', 'That label belongs to a different project')`. Mirror `assertValidParent`'s shape exactly.
- [ ] In `projectsScope(...)` add a `labels` sub-scope: `forProject(projectId)`, `create(projectId, {name, color?})` (workspace-scoped insert, next sortOrder), `update(projectId, labelId, patch)`, `remove(projectId, labelId)`. All workspace-scoped like the sibling repos.
- [ ] In the project task create/update paths, when `projectLabelId` is provided and non-null call `assertValidProjectLabel`; allow explicit `null` to clear.
- [ ] Include `projectLabelId` on the rows returned by `forProject`/board/backlog/`byId`.
- [ ] `pnpm --filter @flowtick/db typecheck` EXIT 0. Commit: `feat(db): project label repo + same-project guard`

### Task 1.3: Permission + Zod + routes
**Files:** `packages/shared/src/permissions.ts` (+ its MATRIX test), `packages/shared/src/projects.ts`, `apps/api/src/routes/projects/` (new `labels.ts` or extend `projects.ts`; mount in the project routes index).
- [ ] Add `'project.labels.manage'` to `PERMISSION_ACTIONS` and the MATRIX as `{ member: false, project_admin: lead, global_admin: true }`. **Update `permissions.test.ts` in lockstep** — it iterates every action × role and throws on a missing entry.
- [ ] Zod: `createProjectLabelInput` `{ name: z.string().min(1).max(60), color: z.string().max(32).optional() }`; `updateProjectLabelInput` `{ name?, color?, sortOrder? }` with a non-empty refine. Add `projectLabelId: z.uuid().nullable().optional()` to `createProjectTaskInput` and `updateProjectTaskInput`.
- [ ] Routes (all under the existing project context/permission helpers): `GET /projects/:id/labels` (viewer), `POST /projects/:id/labels`, `PATCH /projects/:id/labels/:labelId`, `DELETE /projects/:id/labels/:labelId` — the three mutations `requireCan(c, 'project.labels.manage', ctx.resource())`. Each mutation publishes a `project.updated` SSE event (reuse the existing pattern in `projects.ts`).
- [ ] Include the label list in the `GET /projects/:id` payload and `projectLabelId` on board/backlog task rows.
- [ ] Tests in `apps/api/test/` (extend `projects.test.ts` or add `projectLabels.test.ts`): member cannot create (403); non-lead project_admin cannot (403); lead can; global_admin can; wrong-project label on a task → 400; missing label → 404; delete label leaves tasks alive with null label; a task-editor who lacks `project.labels.manage` CAN still set an existing label.
- [ ] `cd apps/api && pnpm exec vitest run test/<file>` green; `pnpm --filter @flowtick/api typecheck` + `--filter @flowtick/shared typecheck` EXIT 0. Commit: `feat(api): project label CRUD + permission + task label field`

**Phase 1 gate:** `pnpm typecheck && pnpm lint && pnpm test` EXIT 0.

---

## Phase 2 — Frontend

### Task 2.1: Data layer
**Files:** `apps/web/src/features/projects/types.ts`, `api.ts`, `hooks.ts`
- [ ] `ProjectLabel { id: string; projectId: string; name: string; color: string | null; sortOrder: number }`; add `projectLabelId?: string | null` to the project task type; add `labels?: ProjectLabel[]` where the project payload is typed.
- [ ] api fns: `listLabels`, `createLabel`, `updateLabel`, `deleteLabel`; pass `projectLabelId` through create/update task.
- [ ] hooks: `useProjectLabels(projectId)`, `useProjectLabelMutations(projectId)` (invalidate the project + board + backlog queries on success — mirror the existing sprint mutation hooks).
- [ ] `pnpm --filter web typecheck` EXIT 0. Commit: `feat(web): project label data layer`

### Task 2.2: Label switcher + manage UI
**Files:** create `apps/web/src/features/projects/components/LabelSwitcher.tsx`, `LabelManagerDialog.tsx`; modify `ProjectHeader.tsx` (mount the switcher), `Board.tsx` + `Backlog.tsx` (apply the filter)
- [ ] `LabelSwitcher`: options `All tasks` · each label · `Unlabeled`. Selection is local component/UI state lifted to `ProjectPage` and passed to Board + Backlog. Renders a "Manage labels…" entry ONLY when the caller may manage (pass a `canManage` boolean computed with the existing `can()`/perm helpers — UX gating only, backend is authoritative).
- [ ] Board/Backlog filter their task lists: `All` → unchanged; a label → `t.projectLabelId === id`; `Unlabeled` → `t.projectLabelId == null`. Filter BEFORE the existing status-column grouping so counts stay consistent.
- [ ] `LabelManagerDialog`: list + create (name, optional color) + rename + delete (confirm, warning that tasks keep existing and become unlabeled). Reuse the project dialog primitives in `features/projects/components/ui.tsx`.
- [ ] Phone: the switcher must not break the responsive header — keep it in the existing scrolling/wrapping row.
- [ ] `pnpm --filter web typecheck` + `build` EXIT 0. Commit: `feat(web): project label switcher + manager`

### Task 2.3: Label on task panel + card, and "Make lead"
**Files:** `BoardTaskPanel.tsx`, `BoardCard.tsx`, `ProjectMembersDialog.tsx`
- [ ] `BoardTaskPanel`: a `Row label="Label"` with a select of the project's labels + "None", disabled unless `mayEdit`; PATCHes `projectLabelId`.
- [ ] `BoardCard`: small colored label chip when the task has one (next to the existing points/subtask badges).
- [ ] `ProjectMembersDialog`: on each NON-lead member row add a "Make lead" button, shown only when the viewer holds `project.edit` (lead or global_admin — the dialog already receives `isGlobalAdmin`; extend the props if needed). On click: `window.confirm` then `PATCH /projects/:id { leadUserId }` via the existing update-project hook; the old lead stays a member.
- [ ] `pnpm --filter web typecheck` + `build` EXIT 0. Commit: `feat(web): task label picker, card chip, make-lead control`

**Phase 2 gate:** `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all EXIT 0.

---

## Phase 3 — SmartPond seed (run after deploy)
**Files:** create `scripts/seed-smartpond-labels.ts`
- [ ] Parameterized like the existing `scripts/seed-*.ts`: honors `DATABASE_URL`, finds the target workspace, creates project **SmartPond** (key `SPD`), creates the 4 labels, inserts the 37 tasks with `descriptionMd: null`, `assigneeId: null`, `dueAt: null`, each linked to its label. Exact titles from the spec. Idempotent-ish: abort with a clear message if a SmartPond project already exists in that workspace.
- [ ] Verify locally against the dev DB first.
- [ ] Commit: `chore(scripts): SmartPond seed with labels`

## Self-review
- Spec coverage: schema+invariant (1.1/1.2), permissions (1.3), CRUD API (1.3), switcher/manage/picker/chip (2.1–2.3), make-lead (2.3), seed (3). Out-of-scope items excluded.
- Names consistent: `projectLabels` / `projectLabelId` / `project.labels.manage` / `assertValidProjectLabel` / `ProjectLabel` / `LabelSwitcher` / `LabelManagerDialog`.
- Batching: Phase 1 = one agent (1.1→1.3); Phase 2 = one agent (2.1→2.3); Phase 3 = me.
