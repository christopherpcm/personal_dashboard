# Subtasks-as-Tasks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the standalone `subtasks` and `checklistItems` tables with a self-referencing `parentTaskId` on the `tasks` table, so subtasks become full tasks (priority/assignee/due date/status) that render grouped-and-collapsible under their parent across all views.

**Architecture:** A subtask *is* a task row with `parentTaskId` set, sharing its parent's home (list/project/workspace). Single-level nesting only (a child cannot itself have children). Both server-side task-CRUD code paths (`taskRepo.ts` for the shared `/v1/tasks` surface, and `projectsDb.ts` for project board/backlog) gain `parentTaskId` support plus two guards: single-level and same-home. The old subtask/checklist tables, repos, routes, schemas, and UI are removed; checklists fold into subtasks.

**Tech Stack:** pnpm monorepo; Drizzle ORM + postgres.js (`packages/db`), Zod (`packages/shared`), hono (`apps/api`), React 18 + Vite + TanStack Query + Zustand (`apps/web`). Tests: Vitest with embedded Postgres (`apps/api/test`).

## Global Constraints

- **Single-level nesting only:** a task can be a parent, a child, or neither — never both. Reject setting `parentTaskId` to a task that itself has a non-null `parentTaskId`.
- **Same-home invariant:** a child task always shares its parent's `listId`/`projectId`/`workspaceId`. No cross-project/cross-list subtasks.
- **Top-level-only counts:** headline counts (sidebar counters, "N tasks" headers, dashboards, `sidebarCounts`) count only tasks with `parentTaskId IS NULL`.
- **Cascade delete:** deleting a parent deletes its subtasks (`onDelete: 'cascade'`).
- **All DB access through `scopedDb`/repo layers** — never raw drizzle outside `packages/db` (ESLint-enforced).
- **Every mutation publishes an SSE event** (`publishEvent`) with ids-only payloads.
- **Zod-validate every payload; check `can(role, action, resource)` server-side.**
- **Migrations are strictly additive to the migration folder** (`drizzle-kit generate` in `packages/db`, next file is `0003_<auto-slug>.sql`), applied at boot under an advisory lock.
- **`pnpm typecheck` exit code is the source of truth** — never grep output for "Done".
- Existing baseline: 402 tests green, typecheck/lint/build clean.

---

## File Structure

**Schema/DB (`packages/db`):**
- `src/schema.ts` — add `tasks.parentTaskId` + index; delete `subtasks` and `checklistItems` tables.
- `src/tasks/taskRepo.ts` — add parentTaskId to create/update with guards; add child-loading to `meta()`; exclude children from top-level `view()`/`sidebarCounts()`; delete all subtask/checklist functions.
- `src/tasks/subtaskGuards.ts` (NEW) — shared `assertValidParent()` helper used by both repos.
- `src/projectsDb.ts` — add parentTaskId to project-task create/update with guards; delete `subtasksForTask`/`checklistForTask`.
- `src/notify/exportImportRepo.ts` — remove subtask/checklist export/import; children export naturally as tasks.
- `drizzle/0003_<auto-slug>.sql` (GENERATED) — the migration.

**Shared (`packages/shared`):**
- `src/tasks/schemas.ts` — add `parentTaskId` to `createTaskInput`/`updateTaskInput`; delete subtask/checklist input schemas.
- `src/projects.ts` — add `parentTaskId` to `createProjectTaskInput`/`updateProjectTaskInput`.
- `src/constants.ts` — delete `MAX_SUBTASK_DEPTH`.

**API (`apps/api`):**
- `src/routes/tasks.ts` — delete 6 subtask/checklist endpoints; add child array to decorate.
- `src/routes/projects/board.ts` — remove subtask/checklist fetch from single-task GET.
- Tests: `test/tasks.test.ts`, `test/projectPanel.test.ts`, `test/exportImport.test.ts`, `test/templates.test.ts`.

**Web (`apps/web`):**
- `src/data/types.ts`, `src/data/TaskDataSource.ts`, `src/data/ApiDataSource.ts`, `src/data/MockDataSource.ts`, `src/data/hooks.ts` — retype Task, drop subtask/checklist client CRUD.
- `src/features/projects/types.ts`, `api.ts`, `hooks.ts` — same for project client layer.
- `src/components/detail/DetailPanel.tsx`, `src/features/projects/components/BoardTaskPanel.tsx` — new inline Subtasks section.
- `src/components/main/TaskRow.tsx`, `src/components/main/TaskGroup.tsx`, `src/components/main/MainView.tsx` — collapse/expand + parent-ref tag.
- `src/features/projects/components/Backlog.tsx`, `BoardCard.tsx` — collapse/expand (backlog), count badge (card).
- `src/features/views/CalendarView.tsx` — parent-ref tag on subtask events.
- `src/features/templates/*` — adjust template payload build/apply.

---

## Task 1: Schema — add `parentTaskId`, drop old tables, generate migration

**Files:**
- Modify: `packages/db/src/schema.ts` (tasks table ~276–326; subtasks ~388–406; checklistItems ~408–426)
- Generate: `packages/db/drizzle/0003_<auto-slug>.sql`

**Interfaces:**
- Produces: `tasks.parentTaskId` column (`uuid`, nullable, self-FK, `onDelete: 'cascade'`); removal of `subtasks` and `checklistItems` table exports.

- [ ] **Step 1: Add the column + index to the `tasks` table**

In `packages/db/src/schema.ts`, inside the `tasks` `pgTable` column block (after `sprintId`, keep near the other FK columns), add:

```ts
    parentTaskId: uuid('parent_task_id').references((): AnyPgColumn => tasks.id, {
      onDelete: 'cascade',
    }),
```

Then in the `tasks` table's `(t) => [ ... ]` index array, add:

```ts
    index('tasks_parent_idx').on(t.parentTaskId),
```

(`AnyPgColumn` is already imported — it's used by `subtasks.parentSubtaskId`. `index` and `uuid` are already imported.)

- [ ] **Step 2: Delete the `subtasks` and `checklistItems` table definitions**

Remove the entire `export const subtasks = pgTable(...)` block and the entire `export const checklistItems = pgTable(...)` block from `packages/db/src/schema.ts`. Leave `taskDependencies` and `taskOccurrences` untouched.

- [ ] **Step 3: Verify schema still type-checks**

Run: `pnpm --filter @flowtick/db typecheck`
Expected: FAILS — many files still import `subtasks`/`checklistItems`. That's expected at this step; note the failing files (they're all handled in later tasks). Confirm the ONLY errors are "has no exported member 'subtasks'/'checklistItems'" (schema itself is valid).

- [ ] **Step 4: Generate the migration**

Run: `pnpm --filter @flowtick/db generate`
Expected: creates `packages/db/drizzle/0003_<slug>.sql` containing `ALTER TABLE "tasks" ADD COLUMN "parent_task_id" uuid`, an FK constraint, a new index, and `DROP TABLE "subtasks"` + `DROP TABLE "checklist_items"`. Open the file and confirm those statements are present.

- [ ] **Step 5: Commit**

```bash
git add packages/db/src/schema.ts packages/db/drizzle/
git commit -m "feat(db): add tasks.parentTaskId, drop subtasks/checklistItems tables"
```

---

## Task 2: Shared guard helper for parent validation

**Files:**
- Create: `packages/db/src/tasks/subtaskGuards.ts`
- Modify: `packages/db/src/tasks/index.ts` (add `export * from './subtaskGuards';`)

**Interfaces:**
- Consumes: `Db` from `../client`, `tasks` from `../schema`, `eq`/`and` from `drizzle-orm`.
- Produces: `async function assertValidParent(db: Db, parentTaskId: string, child: { workspaceId: string; listId: string | null; projectId: string | null }): Promise<void>` — throws `TaskError` (see errors.ts) if parent missing, is itself a child, or has a different home.

- [ ] **Step 1: Look up the existing task-error class**

Read `packages/db/src/tasks/errors.ts` to find the error class/factory used for invalid task operations (e.g. `TaskError` or a `notFound`/`invalid` helper). Use the same throwing convention the repo already uses for bad input so the API layer maps it to the right status.

- [ ] **Step 2: Write the guard**

Create `packages/db/src/tasks/subtaskGuards.ts`:

```ts
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../client';
import { tasks } from '../schema';
import { TaskError } from './errors';

/**
 * Validate a proposed parentTaskId for a child task. Enforces the two
 * subtask invariants: single-level nesting (the parent must not itself be a
 * child) and same-home (the parent must share the child's workspace + list/
 * project home). Throws TaskError on any violation.
 */
export async function assertValidParent(
  db: Db,
  parentTaskId: string,
  child: { workspaceId: string; listId: string | null; projectId: string | null },
): Promise<void> {
  const rows = await db
    .select({
      workspaceId: tasks.workspaceId,
      listId: tasks.listId,
      projectId: tasks.projectId,
      parentTaskId: tasks.parentTaskId,
    })
    .from(tasks)
    .where(and(eq(tasks.id, parentTaskId), isNull(tasks.deletedAt)))
    .limit(1);
  const parent = rows[0];
  if (!parent) throw new TaskError('invalid_parent', 'Parent task not found');
  if (parent.parentTaskId !== null) {
    throw new TaskError('invalid_parent', 'A subtask cannot have its own subtasks');
  }
  if (
    parent.workspaceId !== child.workspaceId ||
    parent.listId !== child.listId ||
    parent.projectId !== child.projectId
  ) {
    throw new TaskError('invalid_parent', 'A subtask must live in the same list/project as its parent');
  }
}
```

Adjust the `TaskError` import + call shape to match whatever `errors.ts` actually exports (from Step 1). If `errors.ts` uses a factory like `taskError(code, message)`, use that instead.

- [ ] **Step 3: Re-export from the barrel**

In `packages/db/src/tasks/index.ts`, add: `export * from './subtaskGuards';`

- [ ] **Step 4: Typecheck this file compiles (ignore unrelated errors)**

Run: `pnpm --filter @flowtick/db typecheck 2>&1 | grep subtaskGuards`
Expected: no output (no errors originating in `subtaskGuards.ts`). Unrelated errors from the still-broken imports elsewhere are fine.

- [ ] **Step 5: Commit**

```bash
git add packages/db/src/tasks/subtaskGuards.ts packages/db/src/tasks/index.ts
git commit -m "feat(db): add assertValidParent guard for subtask invariants"
```

---

## Task 3: `taskRepo` — parentTaskId in create/update, child loading, top-level filtering; delete subtask/checklist code

**Files:**
- Modify: `packages/db/src/tasks/taskRepo.ts` (create ~521; update ~607; view ~239; meta ~479–519; sidebarCounts ~866; subtask/checklist section 946–1156; type exports 56–70; return object 1133–1156; imports 12,32–42)

**Interfaces:**
- Consumes: `assertValidParent` from `./subtaskGuards`; `CreateTaskInput`/`UpdateTaskInput` (now with `parentTaskId`) from `@flowtick/shared`.
- Produces: `TaskViewEntry` gains `subtaskCount: number`, `subtaskDoneCount: number`, `subtasks: TaskViewEntry[]` (children, only populated for top-level rows in list/backlog views). `create`/`update` accept and persist `parentTaskId`. Removes exports `createSubtask`, `updateSubtask`, `deleteSubtask`, `createChecklistItem`, `updateChecklistItem`, `deleteChecklistItem`, `SubtaskRow`, `ChecklistItemRow`, `TaskMeta.subtasks`, `TaskMeta.checklist`.

- [ ] **Step 1: Write failing tests for parentTaskId create + guards**

In `apps/api/test/tasks.test.ts`, replace the `describe('subtasks & checklist', ...)` block (lines ~556–648) with a new `describe('subtasks (parentTaskId)', ...)` block. Add these tests (use the existing helpers in that file for auth/workspace/list setup — mirror how the old block created its parent task):

```ts
describe('subtasks (parentTaskId)', () => {
  it('creates a subtask under a parent in the same list', async () => {
    const parent = await createTask({ title: 'Parent', listId });
    const child = await createTask({ title: 'Child', listId, parentTaskId: parent.id });
    expect(child.parentTaskId).toBe(parent.id);
  });

  it('rejects a subtask whose parent is itself a subtask (single-level)', async () => {
    const parent = await createTask({ title: 'P', listId });
    const child = await createTask({ title: 'C', listId, parentTaskId: parent.id });
    const res = await createTaskRaw({ title: 'GC', listId, parentTaskId: child.id });
    expect(res.status).toBe(400);
  });

  it('rejects a subtask whose parent is in a different list', async () => {
    const otherList = await createList('Other');
    const parent = await createTask({ title: 'P', listId: otherList.id });
    const res = await createTaskRaw({ title: 'C', listId, parentTaskId: parent.id });
    expect(res.status).toBe(400);
  });

  it('cascades delete: deleting a parent removes its subtasks', async () => {
    const parent = await createTask({ title: 'P', listId });
    const child = await createTask({ title: 'C', listId, parentTaskId: parent.id });
    await hardDeleteTask(parent.id); // use whatever the suite uses; if only soft-delete exists, assert child hidden instead
    const got = await getTaskRaw(child.id);
    expect(got.status).toBe(404);
  });

  it('top-level list view excludes children but reports counts', async () => {
    const parent = await createTask({ title: 'P', listId });
    await createTask({ title: 'C1', listId, parentTaskId: parent.id });
    await createTask({ title: 'C2', listId, parentTaskId: parent.id });
    const view = await listTasks({ view: 'inbox' }); // use the suite's list helper
    const parentRow = view.find((t) => t.id === parent.id)!;
    expect(view.some((t) => t.parentTaskId === parent.id)).toBe(false);
    expect(parentRow.subtaskCount).toBe(2);
    expect(parentRow.subtasks).toHaveLength(2);
  });
});
```

Match the actual helper names in `tasks.test.ts` (e.g. it may use raw `app.request(...)` rather than `createTaskRaw`). If a helper doesn't exist, add a thin one at the top of the block. `hardDeleteTask`: if the API only soft-deletes, change that test to assert the child no longer appears in any view after the parent is soft-deleted (cascade on hard delete is DB-level; soft delete should hide children too — see Step 5).

- [ ] **Step 2: Run tests to confirm they fail**

Run: `pnpm --filter @flowtick/api test -- tasks.test.ts`
Expected: FAIL — `parentTaskId` not accepted/persisted yet, subtask block references removed functions.

- [ ] **Step 3: Add parentTaskId to `create`**

In `taskRepo.ts` `create(input)` (~521): after the home (list/project) is resolved and before/at the insert, if `input.parentTaskId` is set, call:

```ts
if (input.parentTaskId) {
  await assertValidParent(db, input.parentTaskId, {
    workspaceId: scope.workspaceId,
    listId: resolvedListId,
    projectId: resolvedProjectId,
  });
}
```

(Use whatever local variables hold the resolved home in `create`.) Include `parentTaskId: input.parentTaskId ?? null` in the `.values({...})` insert. Import `assertValidParent` from `./subtaskGuards` at the top.

- [ ] **Step 4: Add parentTaskId to `update`**

In `update(id, patch)` (~607): if `patch.parentTaskId !== undefined`:
- when non-null, load the current task's home (workspaceId/listId/projectId) and call `assertValidParent(db, patch.parentTaskId, {...currentHome})`; also reject if `patch.parentTaskId === id` (a task can't parent itself).
- include `parentTaskId: patch.parentTaskId` in the `.set({...})`.
Additionally, if this task currently HAS children (is a parent) and the patch tries to set a non-null `parentTaskId` on it, reject (would create a 2nd level). Query `select 1 from tasks where parent_task_id = id limit 1` and throw `TaskError('invalid_parent', ...)` if found.

- [ ] **Step 5: Exclude children from top-level views + soft-delete children with parent**

- In `view(parsed, opts)` (~239): for list/backlog/date views (the "top-level task list" surfaces), add `isNull(tasks.parentTaskId)` to the WHERE conditions so children never appear as their own top-level rows. (Board view is handled in `projectsDb.ts` / board route — leave board query here as-is if `view` doesn't serve the kanban board; confirm which views route through here.)
- In `sidebarCounts` (~866): add `isNull(tasks.parentTaskId)` to every count query so counts are top-level only.
- In `softDelete`: after soft-deleting the parent, also soft-delete its children: `update tasks set deletedAt = now() where parentTaskId = id and deletedAt is null`. In `restore`: do NOT auto-restore children (keep it simple; document this).

- [ ] **Step 6: Load children in `meta()` and expose counts + subtasks**

- In `TaskViewEntry` (interface ~60–64): add `parentTaskId: string | null`, `subtaskCount: number`, `subtaskDoneCount: number`, `subtasks: TaskViewEntry[]`.
- In `meta(taskIds)` (~479–519): remove the `subtasks`/`checklist` map population. Add child loading: `select * from tasks where parentTaskId in (taskIds) and deletedAt is null order by sortOrder`. Group children by `parentTaskId`. For each top-level task, set `subtaskCount` = children length, `subtaskDoneCount` = children where status is a done status (reuse the existing done-status check the repo uses for `completedAt`/status), and `subtasks` = the mapped child `TaskViewEntry[]`.
- Remove `TaskMeta.subtasks`/`TaskMeta.checklist` from the `TaskMeta` interface (~66–70). Remove `SubtaskRow`/`ChecklistItemRow` type aliases (~56–57).

- [ ] **Step 7: Delete the subtask/checklist CRUD section**

Delete lines ~946–1156's subtask/checklist functions (`subtaskDepth`, `mustGetSubtask`, `createSubtask`, `updateSubtask`, `deleteSubtask`, `mustGetChecklistItem`, `createChecklistItem`, `updateChecklistItem`, `deleteChecklistItem`). Remove them from the `return {...}` object (~1150–1155). Remove the `subtasks`/`checklistItems` imports from `../schema` (~32–42) and the `MAX_SUBTASK_DEPTH` import (~12).

- [ ] **Step 8: Run tests to confirm they pass**

Run: `pnpm --filter @flowtick/api test -- tasks.test.ts`
Expected: PASS (the new `subtasks (parentTaskId)` block plus all pre-existing task tests). If other blocks in the file reference removed helpers, update them minimally.

- [ ] **Step 9: Typecheck the db package**

Run: `pnpm --filter @flowtick/db typecheck`
Expected: PASS for taskRepo.ts (projectsDb.ts and exportImportRepo.ts may still error — handled in Tasks 4–5).

- [ ] **Step 10: Commit**

```bash
git add packages/db/src/tasks/ apps/api/test/tasks.test.ts
git commit -m "feat(db): parentTaskId support in taskRepo; remove subtask/checklist CRUD"
```

---

## Task 4: `projectsDb` — parentTaskId in project-task create/update; remove subtask/checklist reads

**Files:**
- Modify: `packages/db/src/projectsDb.ts` (create ~631–662; update ~663–690; subtasksForTask/checklistForTask 604–618; forProject ~579; byId ~595)

**Interfaces:**
- Consumes: `assertValidParent` from `./tasks/subtaskGuards`.
- Produces: project-task `create`/`update` accept `parentTaskId`; `subtasksForTask`/`checklistForTask` removed; project board/backlog queries exclude children as top-level rows and carry `subtaskCount`/`subtaskDoneCount`.

- [ ] **Step 1: Write failing test for project subtask create**

In `apps/api/test/projectPanel.test.ts`, replace the subtask/checklist CRUD tests with a project-subtask test:

```ts
it('creates a subtask on a project task via parentTaskId', async () => {
  const parent = await createProjectTask(projectId, { title: 'P' });
  const child = await createProjectTask(projectId, { title: 'C', parentTaskId: parent.id });
  expect(child.parentTaskId).toBe(parent.id);
});

it('project subtask count shows on board card data', async () => {
  const parent = await createProjectTask(projectId, { title: 'P' });
  await createProjectTask(projectId, { title: 'C', parentTaskId: parent.id });
  const board = await getBoard(projectId);
  const row = findTask(board, parent.id);
  expect(row.subtaskCount).toBe(1);
});
```

Match the file's real helpers.

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @flowtick/api test -- projectPanel.test.ts`
Expected: FAIL.

- [ ] **Step 3: Add parentTaskId to project-task `create`**

In `projectsDb.ts` `create(projectId, values)` (~631–662): add `parentTaskId?: string | null` to the accepted `values` type. If set, call `assertValidParent(db, values.parentTaskId, { workspaceId, listId: null, projectId })` (project tasks have `listId: null`). Include `parentTaskId: values.parentTaskId ?? null` in the insert.

- [ ] **Step 4: Add parentTaskId to project-task `update`**

In `update(projectId, taskId, patch)` (~663–690): add `parentTaskId` to the whitelisted patch `Pick`. Apply the same guards as `taskRepo.update` Step 4 (validate parent, reject self-parent, reject if this task has children). Reuse `assertValidParent`.

- [ ] **Step 5: Exclude children + add counts to board/backlog queries**

In `forProject(projectId, sprintId?)` (~579–594) and the backlog query: add `isNull(tasks.parentTaskId)` so children aren't top-level board/backlog rows. Add a grouped child-count subquery (or a follow-up batch query grouping children by parentTaskId, matching `taskRepo.meta`'s approach) so each returned row carries `subtaskCount`/`subtaskDoneCount`. Also load `subtasks: TaskRow[]` per parent (needed for the backlog expand and the single-task GET detail panel).

- [ ] **Step 6: Remove `subtasksForTask`/`checklistForTask`**

Delete `subtasksForTask` and `checklistForTask` (~604–618) and remove the `subtasks`/`checklistItems` schema imports from `projectsDb.ts`. The single-task GET (board route) will use the `subtasks` array from the row instead (handled in Task 6).

- [ ] **Step 7: Run tests + typecheck**

Run: `pnpm --filter @flowtick/api test -- projectPanel.test.ts` → PASS
Run: `pnpm --filter @flowtick/db typecheck` → PASS (exportImportRepo still pending → Task 5).

- [ ] **Step 8: Commit**

```bash
git add packages/db/src/projectsDb.ts apps/api/test/projectPanel.test.ts
git commit -m "feat(db): parentTaskId support in projectsDb; remove subtask/checklist reads"
```

---

## Task 5: Export/import — drop subtask/checklist handling

**Files:**
- Modify: `packages/db/src/notify/exportImportRepo.ts` (imports ~17; export ~74–90,125–128; import ~281–297)
- Test: `apps/api/test/exportImport.test.ts` (~21–22,34–35,80–88)

**Interfaces:**
- Consumes: nothing new. Children round-trip as ordinary tasks (they already carry `parentTaskId`).
- Produces: export/import no longer references `subtasks`/`checklistItems`.

- [ ] **Step 1: Update the test to drop subtask/checklist assertions, add a parentTaskId round-trip**

In `exportImport.test.ts`: remove `subtasks`/`checklist` from the export type (~21–22) and mapping (~34–35) and the POST payloads (~80–88). Add: create a parent + child task, export, re-import into a fresh workspace, assert the child comes back with a `parentTaskId` pointing at the re-imported parent. (Export order must emit parents before children, or import must resolve parent ids — see Step 3.)

- [ ] **Step 2: Run to confirm failure**

Run: `pnpm --filter @flowtick/api test -- exportImport.test.ts`
Expected: FAIL (compile error on removed fields, or missing parentTaskId round-trip).

- [ ] **Step 3: Update the repo**

- Remove the `checklistItems`/`subtasks` imports (~17).
- Remove the `allSubtasks`/`allChecklist` batch fetch (~74–90) and the `subtasks:`/`checklist:` keys on the exported task JSON (~125–128).
- Include `parentTaskId` in the exported task shape.
- On import (~281–297): remove the `subs`/`checks` inserts. When inserting tasks, tasks already get fresh ids — so build an old-id→new-id map during task insert, then set each imported task's `parentTaskId` to the mapped new id (insert parents first, or do a second pass updating `parentTaskId` after all tasks exist). A second pass is simplest: insert all tasks with `parentTaskId: null`, then `update` each child's `parentTaskId` via the id map.

- [ ] **Step 4: Run tests + typecheck the whole db package**

Run: `pnpm --filter @flowtick/api test -- exportImport.test.ts` → PASS
Run: `pnpm --filter @flowtick/db typecheck` → PASS (whole package clean now).

- [ ] **Step 5: Commit**

```bash
git add packages/db/src/notify/exportImportRepo.ts apps/api/test/exportImport.test.ts
git commit -m "feat(db): export/import subtasks as parentTaskId tasks"
```

---

## Task 6: Shared Zod schemas + API routes cleanup

**Files:**
- Modify: `packages/shared/src/tasks/schemas.ts` (createTaskInput ~24–47; updateTaskInput ~49–71; delete createSubtaskInput/updateSubtaskInput/createChecklistItemInput/updateChecklistItemInput ~121–149)
- Modify: `packages/shared/src/projects.ts` (createProjectTaskInput ~123–134; updateProjectTaskInput ~136–148)
- Modify: `packages/shared/src/constants.ts` (delete `MAX_SUBTASK_DEPTH` ~14)
- Modify: `apps/api/src/routes/tasks.ts` (delete subtask/checklist endpoints 258–310; decorate 90–105)
- Modify: `apps/api/src/routes/projects/board.ts` (single-task GET 248–258)

**Interfaces:**
- Consumes: repo functions from Tasks 3–4.
- Produces: `createTaskInput`/`updateTaskInput`/`createProjectTaskInput`/`updateProjectTaskInput` accept `parentTaskId`; subtask/checklist input schemas + endpoints removed; task JSON in responses carries `parentTaskId`, `subtaskCount`, `subtaskDoneCount`, `subtasks`.

- [ ] **Step 1: Add parentTaskId to task input schemas**

In `packages/shared/src/tasks/schemas.ts`:
- `createTaskInput` (~24–47): add `parentTaskId: z.string().uuid().optional(),`
- `updateTaskInput` (~49–71): add `parentTaskId: z.string().uuid().nullable().optional(),`
- Delete `createSubtaskInput`, `updateSubtaskInput`, `createChecklistItemInput`, `updateChecklistItemInput` (~121–149) and their inferred type exports (`CreateSubtaskInput`, etc.).

In `packages/shared/src/projects.ts`:
- `createProjectTaskInput` (~123–134): add `parentTaskId: z.string().uuid().optional(),`
- `updateProjectTaskInput` (~136–148): add `parentTaskId: z.string().uuid().nullable().optional(),`

In `packages/shared/src/constants.ts`: delete the `MAX_SUBTASK_DEPTH` export (~14).

- [ ] **Step 2: Typecheck shared**

Run: `pnpm --filter @flowtick/shared typecheck`
Expected: PASS.

- [ ] **Step 3: Delete subtask/checklist endpoints + update decorate in tasks.ts**

In `apps/api/src/routes/tasks.ts`:
- Delete the 6 endpoints (POST/PATCH/DELETE `/tasks/:id/subtasks*` ~258–282 and `/tasks/:id/checklist*` ~286–310).
- In `decorate`/`decorateOne` (~90–105): remove `subtasks`/`checklist` attachment; instead pass through `parentTaskId`, `subtaskCount`, `subtaskDoneCount`, and the mapped `subtasks` array from the repo's `TaskViewEntry`. Update the `TaskJson` type (~84–88) to match.
- Remove now-unused imports (subtask/checklist Zod schemas, `assertCanEditTaskChildren` if no longer used — verify).

- [ ] **Step 4: Update project single-task GET in board.ts**

In `apps/api/src/routes/projects/board.ts` single-task GET (~248–258): remove the `subtasksForTask`/`checklistForTask` calls; return the `subtasks` array that now comes from the row (Task 4 Step 5). Ensure the board (~130–140) and backlog (~195–199) responses include `subtaskCount`/`subtaskDoneCount`.

- [ ] **Step 5: Typecheck + run the API test suite**

Run: `pnpm --filter @flowtick/api typecheck` → PASS
Run: `pnpm --filter @flowtick/api test` → all green (fix any straggler test files referencing removed endpoints, e.g. `templates.test.ts` payloads).

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src apps/api/src/routes
git commit -m "feat(api): parentTaskId in task schemas/routes; remove subtask+checklist endpoints"
```

---

## Task 7: Web data layers — retype Task, drop subtask/checklist client CRUD

**Files:**
- Modify: `apps/web/src/data/types.ts` (Task 6–37; delete Subtask 39–45, ChecklistItem 47–52)
- Modify: `apps/web/src/data/TaskDataSource.ts` (interface methods 51–57; CreateTaskInput 84–95; UpdateTaskPatch 97–114; delete SubtaskPatch/ChecklistPatch 116–125)
- Modify: `apps/web/src/data/ApiDataSource.ts` (wire types/maps 36–44,68–69,107,117,139–140; delete 6 CRUD methods 287–330)
- Modify: `apps/web/src/data/MockDataSource.ts` (seed 64–65; delete 6 methods 323–392)
- Modify: `apps/web/src/data/hooks.ts` (delete 6 subtask/checklist hooks 176–252)
- Modify: `apps/web/src/features/projects/types.ts` (ProjectTask 94–95; delete ProjectSubtask 57–64, ProjectChecklistItem 66+)
- Modify: `apps/web/src/features/projects/api.ts` (delete 6 methods 251–295)
- Modify: `apps/web/src/features/projects/hooks.ts` (delete useProjectSubtaskMutations/useProjectChecklistMutations 323–350+)

**Interfaces:**
- Produces: `Task` type gains `parentTaskId?: string | null`, `subtaskCount?: number`, `subtaskDoneCount?: number`, `subtasks?: Task[]`; loses `subtasks: Subtask[]`/`checklist: ChecklistItem[]`. Same for `ProjectTask`. All subtask/checklist client CRUD removed.

- [ ] **Step 1: Retype `Task` and `ProjectTask`**

- `apps/web/src/data/types.ts`: on `Task`, remove `subtasks`/`checklist`; add `parentTaskId?: string | null`, `subtaskCount?: number`, `subtaskDoneCount?: number`, `subtasks?: Task[]`. Delete the `Subtask` and `ChecklistItem` interfaces.
- `apps/web/src/features/projects/types.ts`: same edits on the project task type (~94–95); delete `ProjectSubtask`/`ProjectChecklistItem` (~57–66).

- [ ] **Step 2: Update ApiDataSource mapping**

In `apps/web/src/data/ApiDataSource.ts`: delete `WireSubtask`/`WireChecklistItem` (~36–44), `mapSubtask`/`mapChecklistItem` (~107,117). In the wire task shape (~68–69) read `parentTaskId`/`subtaskCount`/`subtaskDoneCount`/`subtasks` and map them onto `Task` (map nested `subtasks` recursively, one level). Delete the 6 CRUD methods (~287–330). Do the same for `apps/web/src/features/projects/api.ts` (delete ~251–295).

- [ ] **Step 3: Update MockDataSource + hooks**

- `MockDataSource.ts`: remove `subtasks`/`checklist` seed (~64–65) and the 6 methods (~323–392). Add a couple of seeded parent/child tasks (parentTaskId) so the mock UI has something to render.
- `apps/web/src/data/hooks.ts`: delete the 6 subtask/checklist hooks (~176–252).
- `apps/web/src/features/projects/hooks.ts`: delete `useProjectSubtaskMutations`/`useProjectChecklistMutations` (~323–350+).

- [ ] **Step 4: Update TaskDataSource interface**

`apps/web/src/data/TaskDataSource.ts`: delete the 6 interface methods (~51–57) and `SubtaskPatch`/`ChecklistPatch` (~116–125). Add `parentTaskId?: string | null` to `CreateTaskInput` (~84–95) and `UpdateTaskPatch` (~97–114).

- [ ] **Step 5: Typecheck web (expect UI errors only)**

Run: `pnpm --filter web typecheck`
Expected: FAILS only in UI components still using removed types/hooks (`DetailPanel.tsx`, `BoardTaskPanel.tsx`, templates). Confirm data-layer files themselves are clean.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/data apps/web/src/features/projects/types.ts apps/web/src/features/projects/api.ts apps/web/src/features/projects/hooks.ts
git commit -m "feat(web): retype Task with parentTaskId; drop subtask/checklist client CRUD"
```

---

## Task 8: Detail panels — inline Subtasks section (personal + project)

**Files:**
- Modify: `apps/web/src/components/detail/DetailPanel.tsx` (subtask/checklist UI 21–33,222–383,521–~560)
- Modify: `apps/web/src/features/projects/components/BoardTaskPanel.tsx` (subtask/checklist UI 239–398,555–611)
- Create: `apps/web/src/components/detail/SubtaskSection.tsx` (shared UI)

**Interfaces:**
- Consumes: `useCreateTask`/`useUpdateTask`/`useDeleteTask` (existing task hooks) with `parentTaskId`; the parent task's `subtasks?: Task[]`.
- Produces: `SubtaskSection` component: lists child tasks as rows (checkbox + title + quick priority/assignee/due), an "Add subtask" input that creates a task with `parentTaskId`, and clicking a child title calls an `onOpenTask(childId)` callback.

- [ ] **Step 1: Build the shared SubtaskSection**

Create `apps/web/src/components/detail/SubtaskSection.tsx`. Props: `{ parentTask: Task; subtasks: Task[]; canEdit: boolean; onCreate: (title: string) => void; onToggleDone: (id: string, done: boolean) => void; onOpenTask: (id: string) => void; onDelete: (id: string) => void; }`. Render each subtask as a row: done-toggle, title (button → `onOpenTask`), small due-date chip if set, delete on hover. Below, an "Add subtask" text input that calls `onCreate` on Enter. No tree-building (single level). Keep it presentational — mutations are wired by the caller.

- [ ] **Step 2: Replace DetailPanel's Subtasks + Checklist sections**

In `DetailPanel.tsx`: delete `SubtaskNode`/`buildSubtaskTree`/`renderSubtaskNode` (~222–383), the subtask/checklist hook imports (~21–33) and instantiations (~276–281), and the "Checklist" `<Section>` (~534+). Replace the "Subtasks" `<Section>` (~521–533) with `<SubtaskSection ... />`, wiring `onCreate` to `useCreateTask` with `{ title, listId: task.listId, parentTaskId: task.id }`, `onToggleDone` to `useUpdateTask`/complete, `onDelete` to `useDeleteTask`, and `onOpenTask` to the panel's existing task-open mechanism.

- [ ] **Step 3: Replace BoardTaskPanel's Subtasks + Checklist sections**

Same as Step 2 for `BoardTaskPanel.tsx` (~239–398 helpers, ~555–611 sections), but create subtasks with `{ title, projectId, parentTaskId: task.id }` using the project create hook. Wire `onOpenTask` to the board's task-open handler.

- [ ] **Step 4: Typecheck + live-verify**

Run: `pnpm --filter web typecheck` → PASS.
Boot the dev stack (`preview_start` name `flowtick-dev`), open a task's detail panel, add a subtask, set its priority/due date via opening it, confirm it appears in the section and persists on reload. Screenshot.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/detail apps/web/src/features/projects/components/BoardTaskPanel.tsx
git commit -m "feat(web): inline Subtasks section in detail panels (subtasks are tasks)"
```

---

## Task 9: List/backlog views — collapse/expand grouping + parent-ref tag

**Files:**
- Modify: `apps/web/src/components/main/TaskRow.tsx` (title ~142; meta ~144–180)
- Modify: `apps/web/src/components/main/TaskGroup.tsx` (row rendering ~109)
- Modify: `apps/web/src/components/main/MainView.tsx` (groupTasks ~35)
- Modify: `apps/web/src/features/projects/components/Backlog.tsx` (BacklogRow 63–114; sorted list ~165)

**Interfaces:**
- Consumes: `Task.subtasks`, `Task.subtaskCount`, `Task.parentTaskId`.
- Produces: parent rows render a caret + count badge and, when expanded, their `subtasks` as indented child rows; any subtask row whose parent isn't in the same list shows a "↳ Parent title" tag.

- [ ] **Step 1: Add caret + count badge + child rows to TaskRow**

In `TaskRow.tsx`: accept new props `depth?: number` (indent), `expanded?: boolean`, `onToggleExpand?: () => void`, `parentTitle?: string | null`. If `task.subtaskCount` > 0, render a caret button (calls `onToggleExpand`) and a small "N" badge after the title (~142). Indent the row by `depth * 16px`. If `parentTitle` is set, render a subtle "↳ {parentTitle}" line under the title. Keep all existing meta (priority/due/etc.).

- [ ] **Step 2: Render children under expanded parents in TaskGroup**

In `TaskGroup.tsx` (~109): maintain per-parent expand state (a `Set<string>` in local state, default expanded). For each top-level task, render its `TaskRow`; if expanded and `task.subtasks?.length`, render each child as a `TaskRow` with `depth={1}`. `groupTasks` in `MainView.tsx` (~35) already receives top-level-only tasks from the API (children excluded server-side) — no change needed there except confirming children aren't double-counted in group headers.

- [ ] **Step 3: Add collapse/expand to project Backlog**

In `Backlog.tsx` `BacklogRow` (~63–114): add the same caret + count badge after the title (~89). In the `Backlog` container, keep an expand-state set; render each parent's `subtasks` as indented `BacklogRow`s when expanded. The `sorted` array (~165) stays top-level-only (API already excludes children).

- [ ] **Step 4: Typecheck + live-verify**

Run: `pnpm --filter web typecheck` → PASS.
Live: open a personal list and the project Backlog, confirm a parent with subtasks shows the caret+badge, expands/collapses, and children indent with their own priority/due. Screenshot both.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/main apps/web/src/features/projects/components/Backlog.tsx
git commit -m "feat(web): collapse/expand subtask grouping in list + backlog views"
```

---

## Task 10: Board card badge + Calendar parent-ref tag + templates fixup

**Files:**
- Modify: `apps/web/src/features/projects/components/BoardCard.tsx` (meta row ~45)
- Modify: `apps/web/src/features/views/CalendarView.tsx` (eventsFromTasks ~42; renderEvent)
- Modify: `apps/web/src/features/templates/SaveTemplateButton.tsx` (~38–41), `TemplatePicker.tsx` (~17–18), `useTemplates.ts` (~70–71)

**Interfaces:**
- Consumes: `Task.subtaskCount`/`subtaskDoneCount`/`parentTaskId`.
- Produces: board cards show "done/total subtasks" badge; calendar subtask events show "↳ parent" tag; templates no longer reference removed subtask/checklist client CRUD.

- [ ] **Step 1: Board card badge**

In `BoardCard.tsx` meta row (~45): if `task.subtaskCount` > 0, render a small badge `☑ {subtaskDoneCount}/{subtaskCount}` alongside `PointsBadge`.

- [ ] **Step 2: Calendar parent-ref tag**

In `CalendarView.tsx` `eventsFromTasks` (~42): include `parentTaskId` and a parent-title lookup in `extendedProps`. In `renderEvent`, if the event is a subtask whose parent isn't also rendered in the current range, prefix/suffix a subtle "↳ {parentTitle}" label. (Parent titles can come from the same `rangeTasks` set or a lookup map built once.)

- [ ] **Step 3: Templates fixup**

- `SaveTemplateButton.tsx` (~38–41): build the template payload's `subtasks` from `task.subtasks` (the child tasks) — title + optionally priority/due — instead of the old `Subtask[]`. Drop `checklist`.
- `useTemplates.ts` (~70–71): "apply template" now creates child tasks via `useCreateTask` with `parentTaskId` instead of `ds.createSubtask`/`ds.createChecklistItem`.
- `TemplatePicker.tsx` (~17–18): update preview text (count of subtasks).
- If the template *storage* shape (jsonb) changes, keep it backward-tolerant (ignore an old `checklist` key if present).

- [ ] **Step 4: Full typecheck + lint + build + verify**

Run: `pnpm typecheck` (whole repo) → PASS (check exit code).
Run: `pnpm lint` → PASS.
Run: `pnpm build` → PASS.
Live: board card badge visible; drag a card (board still works); calendar shows a subtask event with parent tag. Screenshot.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/features/projects/components/BoardCard.tsx apps/web/src/features/views/CalendarView.tsx apps/web/src/features/templates
git commit -m "feat(web): board subtask badge, calendar parent tag, template fixups"
```

---

## Task 11: Full suite green + final verification

**Files:** none (verification only), plus any straggler test fixes.

- [ ] **Step 1: Run every suite**

Run: `pnpm test` (shared/db/api) → all green. Fix any remaining references to removed subtask/checklist code in test files (`board.test.ts`, `sprints.test.ts`, `dateViewsScope.test.ts`, `mywork.test.ts`, `recurrence.test.ts`, `collab.test.ts`, `stats.test.ts`, `templates.test.ts`).

- [ ] **Step 2: Whole-repo gates**

Run: `pnpm typecheck` (check exit code) → PASS.
Run: `pnpm lint` → PASS.
Run: `pnpm build` → PASS.

- [ ] **Step 3: End-to-end live smoke on a fresh isolated stack**

Boot an isolated dev stack. Create a parent task, add 2 subtasks, give each a priority/assignee/due date. Verify: list view groups + collapses them; board shows the badge; calendar shows a subtask with a parent tag; deleting the parent removes the subtasks; sidebar counts unchanged by subtasks. Screenshot the key states.

- [ ] **Step 4: Update RESUME.md**

Add a short entry noting subtasks are now `parentTaskId` tasks and `subtasks`/`checklistItems` tables were dropped (migration 0003).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "test: green suite for subtasks-as-tasks; update RESUME.md"
```

---

## Notes on production migration

Migration `0003` drops `subtasks` and `checklist_items` and is applied automatically at container boot under an advisory lock. Before this ships to **production RDS**, get an explicit go-ahead (per the spec) — it destroys any data in those two tables. Local/embedded and demo data loss is accepted.
