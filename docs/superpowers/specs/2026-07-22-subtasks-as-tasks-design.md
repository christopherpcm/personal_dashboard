# Subtasks-as-tasks redesign

## Problem

Subtasks today (`packages/db/src/schema.ts` — `subtasks` table) are lightweight
checklist items: a title and a done flag, nested via `parentSubtaskId`, with no
priority, assignee, or due date. They only ever render inside their parent
task's detail panel — never on the board, backlog, or calendar. Separately,
tasks also have a `checklistItems` table — an even simpler flat checkbox list,
functionally overlapping with subtasks.

The ask: subtasks should be full tasks (priority, assignee, due date, status),
visible in the main views, grouped under their parent with collapse/expand,
matching an epic/sub-issue style presentation.

## Decision: subtasks are tasks

Add a self-referencing `parentTaskId` column to the `tasks` table. A subtask
*is* a task row with `parentTaskId` set — not a parallel entity. This means
subtasks get every existing task feature for free (permissions, visibility,
priority/assignee/due-date UI, auto-scheduling eligibility, SSE events,
drag-and-drop) because they're the same underlying thing, not a lookalike
that has to be built and maintained twice.

The `subtasks` and `checklistItems` tables are dropped entirely — checklists
fold into the same subtask concept, giving the app one nested-item model
instead of two similar-but-different ones. Existing rows in both tables are
demo data and are not migrated.

**Rejected alternative:** keep `subtasks` as its own table and bolt on the
missing columns (priority, assignee, due date, status) to mirror `tasks`.
Rejected because it means re-implementing a parallel copy of nearly
everything tasks already do — permission checks, board/backlog queries,
calendar integration, the priority/assignee UI components — forever, for a
worse result than reusing the real thing.

## Data model

- `tasks.parent_task_id: uuid references tasks.id (onDelete: cascade)`, nullable.
- **Single-level nesting only.** A task can be a parent, a child, or neither —
  never both. Enforced at the app layer (not expressible as a plain SQL
  check): setting `parentTaskId` is rejected if the chosen parent already has
  a non-null `parentTaskId` of its own.
- **Same-home invariant.** A child task always shares its parent's `listId` /
  `projectId` / `workspaceId`. Enforced on create and on any reparenting —
  no cross-project or cross-list subtasks.
- Ordering under a parent uses the existing `tasks.sortOrder` column, same
  mechanism as top-level task ordering.
- No new enum values, no new tables. Every other task field (priority,
  assignee, due date, status, estimates, recurrence) already exists.

## Permissions & visibility

No new permission actions. A subtask inherits its parent's home, so the
existing visibility model (`packages/db/src/tasks/visibility.ts`) already
covers it: a subtask of a personal task is owner-only; a subtask of a project
task is project-member-only. The only new guard is on write: `parentTaskId`
may only be set to a task the caller can already see, and only if that target
isn't itself a child (single-level enforcement).

## API surface

- `POST /v1/tasks` (and the project-task equivalent) accepts an optional
  `parentTaskId`.
- `PATCH /v1/tasks/:id` allows setting or clearing `parentTaskId` (reparent,
  or promote a subtask back to top-level), subject to the single-level and
  same-home guards above.
- List/board/backlog `GET` endpoints add `subtaskCount` / `subtaskDoneCount`
  per top-level task (for the board's badge), and, where the view needs it,
  an embedded `subtasks: Task[]` array on each top-level task for list-view
  expand/collapse — fetched via a join in the same query, not N+1 requests.
- Deleting a parent cascades to its subtasks (matches the existing
  `onDelete: cascade` convention elsewhere in the schema).

## UI changes per view

- **Personal task lists (Today/Next7/etc.) & project Backlog table:** parent
  rows get a collapse/expand caret plus a small subtask-count badge. Expanded,
  each subtask renders as its own indented, full row — own checkbox, priority,
  assignee, due date. A subtask whose parent isn't present in the current
  filtered view still renders on its own, with a small "↳ Parent title" tag,
  so its origin is never ambiguous.
- **Kanban board:** unchanged card layout. The parent card shows a
  "3/5 subtasks" badge; subtasks do not get independent board cards.
- **Calendar:** a subtask with its own due date appears as its own event, same
  as any task, with the same "↳ Parent title" tag when its parent isn't shown
  in view.
- **Task detail panel:** the existing separate "Subtasks" and "Checklist"
  sections are replaced by one "Subtasks" section — add/reorder/complete
  child tasks inline, with a quick-set for priority/assignee/due date without
  leaving the panel. Clicking a subtask's title opens its own full detail
  panel, with a small "↳ Parent title" back-link at the top.
- **Headline counts** (sidebar counters, "N Tasks" headers, project
  dashboards) count top-level tasks only — a task with 3 subtasks still
  counts as 1.

## Migration & rollout

One additive Drizzle migration: add `tasks.parent_task_id`; drop the
`subtasks` and `checklist_items` tables (and the now-dead repo/route/UI code
for both). This is destructive to those two tables' data. Local/demo data
loss is accepted; before this migration runs against **production** RDS, a
final explicit confirmation is required — migrations are one-way once
applied.

## Testing

Extend the existing task visibility/permission suites with: same-home
enforcement, single-level-nesting rejection, cascade-delete of subtasks with
their parent, and count-semantics (top-level only) across list/backlog/board
endpoints.
