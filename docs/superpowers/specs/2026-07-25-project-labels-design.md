# Project labels (epic-style) + global-admin lead control

## Problem

Teams need to group a project's tasks into shared, named buckets ("PRODUCT
DEVELOPMENT", "SUR VEJO PROJECT", "LOGISTICS") and view the board for one
bucket at a time — Jira Epics, essentially.

FlowTick's existing `tags` cannot do this: they are **personal and
owner-scoped** (`tags.ownerUserId`), deliberately invisible on shared project
UI (a `[DECISION]` in plan.md; `BoardTaskPanel` states "DELIBERATELY NO tags
here"). Tagging project tasks personally would leave teammates seeing
untagged work. A shared, project-scoped concept is needed instead — and that
is a different concept, not a change to tags.

Separately, a **global admin cannot change a project's lead from the UI**: the
API supports it (`PATCH /projects/:id` accepts `leadUserId`, permission
`project.edit` is `global_admin: true`) but `ProjectMembersDialog` only renders
a static "Lead" badge with no control.

## Decisions

- **One label per task** (nullable) — epic-style, not many-to-many. The label
  boards plus "Unlabeled" therefore partition the project exactly; a task can
  never appear on two boards.
- **Labels are project-scoped and shared** — every project member sees the
  same labels. Personal `tags` are untouched.
- **Managing labels** (create/rename/recolor/delete): project lead +
  global_admin, mirroring `project.edit` / `project.members.manage`
  (`project_admin` gets it on projects they lead).
- **Assigning a label to a task**: anyone who can already edit that task
  (`canEditTask` — assignee, creator, lead, or global admin).
- **"Board per label" is a view switcher, not duplicated boards** — the same
  board filtered by label. Equivalent UX, far less machinery, cannot drift.

## Data model

New table `project_labels`:
- `id` uuid pk, `workspaceId` uuid FK→workspaces (cascade),
  `projectId` uuid FK→projects (cascade), `name` text notNull,
  `color` text nullable, `sortOrder` double precision notNull default 0,
  `createdAt` timestamptz.
- Unique on `(projectId, name)`; index on `(projectId)`.

`tasks.projectLabelId`: uuid nullable FK→`project_labels.id`
`onDelete: 'set null'` (deleting a label unlabels its tasks, never deletes
work), indexed. Exactly parallel to the existing `tasks.sprintId`.

**Invariant:** a task's label must belong to the same project as the task.
Enforced app-side in a guard (mirroring `assertValidParent`), rejected with
400 `invalid_request`; a missing label → 404.

## API

- `GET    /v1/projects/:id/labels` — list (any project viewer)
- `POST   /v1/projects/:id/labels` — create (`project.labels.manage`)
- `PATCH  /v1/projects/:id/labels/:labelId` — rename/recolor/reorder (same)
- `DELETE /v1/projects/:id/labels/:labelId` — delete; affected tasks'
  `projectLabelId` becomes null (same permission)
- `projectLabelId` accepted on `createProjectTaskInput` /
  `updateProjectTaskInput` (guarded by `canEditTask`, plus the same-project
  invariant)
- Board/backlog task rows carry `projectLabelId`; the project payload carries
  the label list so the UI can render the switcher without an extra fetch.

New permission action `project.labels.manage`:
`{ member: false, project_admin: lead, global_admin: true }`.

## UI

- **Label switcher** above the board and backlog: `All tasks · <label>… ·
  Unlabeled`. Filters the current sprint's tasks by label client-side (the
  board already has the rows). Selection is per-project UI state.
- **"Manage labels"** entry in that switcher, visible only with
  `project.labels.manage`: create / rename / recolor / delete.
- **Label picker in `BoardTaskPanel`** — a `Row` like Sprint/Assignee, enabled
  when the user may edit the task.
- **Label chip on `BoardCard`** (small, colored) so labels are visible on the
  board itself.
- **"Make lead" control in `ProjectMembersDialog`** — on each non-lead member
  row, visible to `project.edit` holders (lead + global_admin); calls the
  existing `PATCH /projects/:id { leadUserId }`. Confirms first. This closes
  the global-admin gap; add/remove member and force-remove-lead already exist.

## Seed: SmartPond

Create project **SmartPond** in the production workspace with 4 labels and 37
tasks, titles exactly as supplied, `descriptionMd` empty, no assignee, no due
date (to be filled in later by the team):
- **PRODUCT DEVELOPMENT** — 17 tasks
- **SUR VEJO PROJECT PREP for Big Pond** — 4 tasks
- **SUR VEJO PROJECT** — 15 tasks
- **LOGISTICS** — 1 task

## Out of scope

- Multi-label per task; cross-project labels; label-based reporting/rollups.
- Changing personal `tags` in any way.
- Group-by-label board columns (the switcher covers the stated need).

## Testing

- Guard: same-project invariant (400), missing label (404).
- Permissions: member cannot create a label; non-lead `project_admin` cannot;
  lead and global_admin can. A task-editor can set a label without holding
  `project.labels.manage`.
- Delete label → its tasks survive with `projectLabelId = null`.
- Board/backlog responses include `projectLabelId` and the label list.
- Lead change via `PATCH /projects/:id` by a global admin who is not the lead.

Frontend is verified by typecheck/lint/build plus the authenticated pass by
the user (Cognito blocks automated login).
