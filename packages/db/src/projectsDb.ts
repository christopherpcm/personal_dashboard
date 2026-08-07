/**
 * Phase 4 query layer: projects, project members, sprints, board/backlog
 * tasks, comments, activity, dependencies, notifications, workload.
 *
 * Mirrors the scopedDb contract (plan.md §5.4): every query injects
 * `workspace_id = $ws`; scoping columns are never taken from the caller.
 * Kept in its own file so sibling waves extending scopedDb.ts never conflict.
 */
import { and, asc, desc, eq, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { TaskStatus } from '@flowtick/shared';
import type { Db } from './client';
import {
  activityLog,
  comments,
  lists,
  memberships,
  notifications,
  projectLabels,
  projectMembers,
  projects,
  sprints,
  taskAssignees,
  taskDependencies,
  tasks,
  users,
} from './schema';
import { assertValidProjectLabel } from './projects/labelGuards';
import { assertValidParent } from './tasks/subtaskGuards';
import { DomainError } from './tasks/errors';
import { OPEN_STATUSES } from './tasks/visibility';

export type ProjectRow = typeof projects.$inferSelect;
export type SprintRow = typeof sprints.$inferSelect;
export type ProjectLabelRow = typeof projectLabels.$inferSelect;
// TaskRow/TaskViewEntry are exported by ./tasks (taskRepo); re-defining them
// here made the package index re-export ambiguous.
import type { TaskRow, TaskViewEntry } from './tasks';
export type CommentRow = typeof comments.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;

export type ProjectsScope = ReturnType<typeof projectsScope>;

/** Sprint lifecycle transition results (routes translate to HTTP statuses). */
export type SprintTransition =
  | { kind: 'ok'; sprint: SprintRow; movedTaskIds?: string[] }
  | { kind: 'not_found' }
  | { kind: 'bad_state'; sprint: SprintRow }
  | { kind: 'active_exists'; active: SprintRow }
  | { kind: 'invalid_target' };

export interface ActivityInput {
  entityType: string;
  entityId: string;
  actorId: string;
  action: string;
  meta?: Record<string, unknown>;
}

export function projectsScope(db: Db, workspaceId: string) {
  const notDeletedProject = and(eq(projects.workspaceId, workspaceId), isNull(projects.deletedAt));

  const projectTaskGuard = (projectId: string) =>
    and(
      eq(tasks.workspaceId, workspaceId),
      eq(tasks.projectId, projectId),
      isNull(tasks.deletedAt),
    );

  const labelGuard = (projectId: string) =>
    and(eq(projectLabels.workspaceId, workspaceId), eq(projectLabels.projectId, projectId));

  /** Closed = NOT open (done/wontdo) — the same predicate taskRepo uses. */
  const isClosed = (row: { status: TaskRow['status'] }): boolean =>
    !(OPEN_STATUSES as readonly string[]).includes(row.status);

  /**
   * Batch-attach single-level child tasks (subtasks) to a set of top-level
   * rows, grouping children by parentTaskId in ONE query (mirrors
   * taskRepo.meta — never N+1). Each row gains subtasks + count + done-count.
   */
  async function withSubtasks(rows: TaskRow[]): Promise<TaskViewEntry[]> {
    const ids = rows.map((r) => r.id);
    const children =
      ids.length === 0
        ? []
        : await db
            .select()
            .from(tasks)
            .where(
              and(
                eq(tasks.workspaceId, workspaceId),
                inArray(tasks.parentTaskId, ids),
                isNull(tasks.deletedAt),
              ),
            )
            .orderBy(asc(tasks.sortOrder), asc(tasks.createdAt));
    const byParent = new Map<string, TaskViewEntry[]>();
    for (const child of children) {
      const parentId = child.parentTaskId;
      if (!parentId) continue;
      const arr = byParent.get(parentId) ?? [];
      arr.push(child);
      byParent.set(parentId, arr);
    }
    return rows.map((r) => {
      const kids = byParent.get(r.id) ?? [];
      return {
        ...r,
        subtasks: kids,
        subtaskCount: kids.length,
        subtaskDoneCount: kids.filter(isClosed).length,
      };
    });
  }

  /** Batch-attach the full assignee-id set (primary included) onto each row. */
  async function withAssignees<T extends TaskViewEntry>(rows: T[]): Promise<T[]> {
    const ids = rows.map((r) => r.id);
    const assigneeRows =
      ids.length === 0
        ? []
        : await db
            .select({ taskId: taskAssignees.taskId, userId: taskAssignees.userId })
            .from(taskAssignees)
            .where(inArray(taskAssignees.taskId, ids));
    const byTask = new Map<string, string[]>();
    for (const r of assigneeRows) {
      const arr = byTask.get(r.taskId) ?? [];
      arr.push(r.userId);
      byTask.set(r.taskId, arr);
    }
    return rows.map((r) => ({ ...r, assigneeIds: byTask.get(r.id) ?? [] }));
  }

  /** Insert-or-replace this task's assignee set; demotes the primary if dropped. */
  async function replaceAssignees(taskId: string, userIds: string[]): Promise<void> {
    const uniqueIds = [...new Set(userIds)];
    await db.transaction(async (tx) => {
      await tx
        .delete(taskAssignees)
        .where(and(eq(taskAssignees.taskId, taskId), eq(taskAssignees.workspaceId, workspaceId)));
      if (uniqueIds.length > 0) {
        await tx
          .insert(taskAssignees)
          .values(uniqueIds.map((userId) => ({ taskId, userId, workspaceId })))
          .onConflictDoNothing();
      }
      const rows = await tx
        .select({ assigneeId: tasks.assigneeId })
        .from(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)))
        .limit(1);
      const current = rows[0];
      if (current?.assigneeId && !uniqueIds.includes(current.assigneeId)) {
        await tx
          .update(tasks)
          .set({ assigneeId: null, updatedAt: new Date() })
          .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)));
      }
    });
  }

  /** Set the primary assignee; also adds them to the full assignee set (invariant). */
  async function setPrimaryAssignee(
    projectId: string,
    taskId: string,
    userId: string | null,
  ): Promise<(TaskRow & { assigneeIds: string[] }) | null> {
    return db.transaction(async (tx) => {
      const rows = await tx
        .update(tasks)
        .set({ assigneeId: userId, updatedAt: new Date() })
        .where(and(eq(tasks.id, taskId), projectTaskGuard(projectId)))
        .returning();
      const row = rows[0];
      if (!row) return null;
      if (userId !== null) {
        await tx
          .insert(taskAssignees)
          .values({ taskId, userId, workspaceId })
          .onConflictDoNothing();
      }
      const assigneeRows = await tx
        .select({ userId: taskAssignees.userId })
        .from(taskAssignees)
        .where(eq(taskAssignees.taskId, taskId));
      return { ...row, assigneeIds: assigneeRows.map((r) => r.userId) };
    });
  }

  return {
    workspaceId,

    // ------------------------------------------------------------------
    // Projects
    // ------------------------------------------------------------------
    projects: {
      /** All (non-deleted) projects in the workspace — global_admin view. */
      async all() {
        return db
          .select()
          .from(projects)
          .where(notDeletedProject)
          .orderBy(asc(projects.createdAt));
      },
      /** Projects the user is a member of. */
      async forUser(userId: string) {
        return db
          .select({ project: projects })
          .from(projects)
          .innerJoin(
            projectMembers,
            and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)),
          )
          .where(notDeletedProject)
          .orderBy(asc(projects.createdAt))
          .then((rows) => rows.map((r) => r.project));
      },
      async byId(id: string) {
        const rows = await db
          .select()
          .from(projects)
          .where(and(eq(projects.id, id), notDeletedProject))
          .limit(1);
        return rows[0] ?? null;
      },
      async keyExists(key: string, excludeProjectId?: string) {
        const rows = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.workspaceId, workspaceId), eq(projects.key, key)))
          .limit(2);
        return rows.some((r) => r.id !== excludeProjectId);
      },
      /** Create the project and its initial member set in one transaction. */
      async create(
        values: {
          name: string;
          key: string;
          description?: string | undefined;
          color?: string | undefined;
          leadUserId: string;
        },
        initialMemberIds: string[],
      ) {
        return db.transaction(async (tx) => {
          const rows = await tx
            .insert(projects)
            .values({ ...values, workspaceId })
            .returning();
          const project = rows[0];
          if (!project) throw new Error('project insert returned no row');
          const memberValues = [...new Set(initialMemberIds)].map((userId) => ({
            projectId: project.id,
            userId,
            workspaceId,
          }));
          if (memberValues.length > 0) {
            await tx.insert(projectMembers).values(memberValues).onConflictDoNothing();
          }
          return project;
        });
      },
      async update(
        id: string,
        patch: Partial<
          Pick<ProjectRow, 'name' | 'key' | 'description' | 'color' | 'status' | 'leadUserId'>
        >,
      ) {
        const rows = await db
          .update(projects)
          .set({ ...patch, updatedAt: new Date() })
          .where(and(eq(projects.id, id), notDeletedProject))
          .returning();
        return rows[0] ?? null;
      },
      async softDelete(id: string) {
        const rows = await db
          .update(projects)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(projects.id, id), notDeletedProject))
          .returning();
        return rows[0] ?? null;
      },
      /**
       * Overview cards for the /projects page: every project the caller can see
       * (all for global_admin; else the ones they're a member of), each with its
       * members, active sprint, and active-sprint done/total task counts. A small
       * fixed number of set-based queries — never one per project.
       */
      async overview(userId: string, isGlobalAdmin: boolean) {
        const projectRows = isGlobalAdmin
          ? await db.select().from(projects).where(notDeletedProject).orderBy(asc(projects.createdAt))
          : await db
              .select({ project: projects })
              .from(projects)
              .innerJoin(
                projectMembers,
                and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)),
              )
              .where(notDeletedProject)
              .orderBy(asc(projects.createdAt))
              .then((rows) => rows.map((r) => r.project));

        if (projectRows.length === 0) return [];
        const projectIds = projectRows.map((p) => p.id);

        const [memberRows, activeSprints] = await Promise.all([
          db
            .select({
              projectId: projectMembers.projectId,
              userId: projectMembers.userId,
              email: users.email,
              displayName: users.displayName,
            })
            .from(projectMembers)
            .innerJoin(users, eq(projectMembers.userId, users.id))
            .where(
              and(
                eq(projectMembers.workspaceId, workspaceId),
                inArray(projectMembers.projectId, projectIds),
              ),
            )
            .orderBy(asc(users.email)),
          db
            .select()
            .from(sprints)
            .where(
              and(
                eq(sprints.workspaceId, workspaceId),
                inArray(sprints.projectId, projectIds),
                eq(sprints.status, 'active'),
              ),
            ),
        ]);

        const sprintByProject = new Map(activeSprints.map((s) => [s.projectId, s]));
        const activeSprintIds = activeSprints.map((s) => s.id);

        const countsBySprint = new Map<string, { done: number; total: number }>();
        if (activeSprintIds.length > 0) {
          const countRows = await db
            .select({
              sprintId: tasks.sprintId,
              status: tasks.status,
              count: sql<number>`count(*)::int`,
            })
            .from(tasks)
            .where(
              and(
                eq(tasks.workspaceId, workspaceId),
                inArray(tasks.sprintId, activeSprintIds),
                isNull(tasks.deletedAt),
              ),
            )
            .groupBy(tasks.sprintId, tasks.status);
          for (const row of countRows) {
            if (!row.sprintId) continue;
            const entry = countsBySprint.get(row.sprintId) ?? { done: 0, total: 0 };
            entry.total += row.count;
            if (row.status === 'done') entry.done += row.count;
            countsBySprint.set(row.sprintId, entry);
          }
        }

        const membersByProject = new Map<
          string,
          Array<{ userId: string; email: string; displayName: string | null }>
        >();
        for (const m of memberRows) {
          const arr = membersByProject.get(m.projectId) ?? [];
          arr.push({ userId: m.userId, email: m.email, displayName: m.displayName });
          membersByProject.set(m.projectId, arr);
        }

        return projectRows.map((p) => {
          const sprint = sprintByProject.get(p.id) ?? null;
          const counts = sprint
            ? (countsBySprint.get(sprint.id) ?? { done: 0, total: 0 })
            : { done: 0, total: 0 };
          return {
            id: p.id,
            name: p.name,
            key: p.key,
            color: p.color,
            leadUserId: p.leadUserId,
            status: p.status,
            members: (membersByProject.get(p.id) ?? []).map((m) => ({
              ...m,
              isLead: m.userId === p.leadUserId,
            })),
            activeSprint: sprint
              ? {
                  id: sprint.id,
                  name: sprint.name,
                  startDate: sprint.startDate,
                  endDate: sprint.endDate,
                }
              : null,
            doneCount: counts.done,
            totalCount: counts.total,
          };
        });
      },
    },

    // ------------------------------------------------------------------
    // Project members
    // ------------------------------------------------------------------
    members: {
      async ofProject(projectId: string) {
        return db
          .select({
            userId: projectMembers.userId,
            email: users.email,
            displayName: users.displayName,
          })
          .from(projectMembers)
          .innerJoin(users, eq(projectMembers.userId, users.id))
          .where(
            and(eq(projectMembers.projectId, projectId), eq(projectMembers.workspaceId, workspaceId)),
          )
          .orderBy(asc(users.email));
      },
      async isMember(projectId: string, userId: string) {
        const rows = await db
          .select({ userId: projectMembers.userId })
          .from(projectMembers)
          .where(
            and(
              eq(projectMembers.projectId, projectId),
              eq(projectMembers.userId, userId),
              eq(projectMembers.workspaceId, workspaceId),
            ),
          )
          .limit(1);
        return rows.length > 0;
      },
      async add(projectId: string, userId: string) {
        const rows = await db
          .insert(projectMembers)
          .values({ projectId, userId, workspaceId })
          .onConflictDoNothing()
          .returning();
        return rows[0] ?? null; // null => already a member
      },
      /** Remove a member and unassign their open tasks in this project. */
      async remove(projectId: string, userId: string) {
        return db.transaction(async (tx) => {
          const removed = await tx
            .delete(projectMembers)
            .where(
              and(
                eq(projectMembers.projectId, projectId),
                eq(projectMembers.userId, userId),
                eq(projectMembers.workspaceId, workspaceId),
              ),
            )
            .returning();
          if (removed.length === 0) return false;
          await tx
            .update(tasks)
            .set({ assigneeId: null, updatedAt: new Date() })
            .where(and(projectTaskGuard(projectId), eq(tasks.assigneeId, userId)));
          // Drop them from every task_assignees row in this project too —
          // they're no longer a project member, so they can't stay assigned.
          await tx.delete(taskAssignees).where(
            and(
              eq(taskAssignees.userId, userId),
              eq(taskAssignees.workspaceId, workspaceId),
              inArray(
                taskAssignees.taskId,
                tx.select({ id: tasks.id }).from(tasks).where(projectTaskGuard(projectId)),
              ),
            ),
          );
          return true;
        });
      },
      /** All workspace members (for mention matching + candidate pickers). */
      async workspaceMembers() {
        return db
          .select({
            userId: memberships.userId,
            role: memberships.role,
            email: users.email,
            displayName: users.displayName,
          })
          .from(memberships)
          .innerJoin(users, eq(memberships.userId, users.id))
          // evicted users are not candidates and not @mentionable (RT-2)
          .where(and(eq(memberships.workspaceId, workspaceId), isNull(memberships.removedAt)))
          .orderBy(asc(users.email));
      },
      async isWorkspaceMember(userId: string) {
        const rows = await db
          .select({ userId: memberships.userId })
          .from(memberships)
          .where(
            and(
              eq(memberships.workspaceId, workspaceId),
              eq(memberships.userId, userId),
              isNull(memberships.removedAt),
            ),
          )
          .limit(1);
        return rows.length > 0;
      },
    },

    // ------------------------------------------------------------------
    // Sprints
    // ------------------------------------------------------------------
    sprints: {
      async forProject(projectId: string) {
        return db
          .select()
          .from(sprints)
          .where(and(eq(sprints.workspaceId, workspaceId), eq(sprints.projectId, projectId)))
          .orderBy(asc(sprints.createdAt));
      },
      async byId(projectId: string, sprintId: string) {
        const rows = await db
          .select()
          .from(sprints)
          .where(
            and(
              eq(sprints.id, sprintId),
              eq(sprints.projectId, projectId),
              eq(sprints.workspaceId, workspaceId),
            ),
          )
          .limit(1);
        return rows[0] ?? null;
      },
      async activeForProject(projectId: string) {
        const rows = await db
          .select()
          .from(sprints)
          .where(
            and(
              eq(sprints.workspaceId, workspaceId),
              eq(sprints.projectId, projectId),
              eq(sprints.status, 'active'),
            ),
          )
          .limit(1);
        return rows[0] ?? null;
      },
      async create(
        projectId: string,
        values: {
          name: string;
          goal?: string | undefined;
          startDate?: string | undefined;
          endDate?: string | undefined;
        },
      ) {
        const rows = await db
          .insert(sprints)
          .values({ ...values, projectId, workspaceId })
          .returning();
        const row = rows[0];
        if (!row) throw new Error('sprint insert returned no row');
        return row;
      },
      async update(
        projectId: string,
        sprintId: string,
        patch: Partial<Pick<SprintRow, 'name' | 'goal' | 'startDate' | 'endDate'>>,
      ) {
        const rows = await db
          .update(sprints)
          .set({ ...patch, updatedAt: new Date() })
          .where(
            and(
              eq(sprints.id, sprintId),
              eq(sprints.projectId, projectId),
              eq(sprints.workspaceId, workspaceId),
            ),
          )
          .returning();
        return rows[0] ?? null;
      },
      /** Delete a sprint; its tasks fall back to the backlog. */
      async delete(projectId: string, sprintId: string) {
        return db.transaction(async (tx) => {
          await tx
            .update(tasks)
            .set({ sprintId: null, updatedAt: new Date() })
            .where(and(projectTaskGuard(projectId), eq(tasks.sprintId, sprintId)));
          const rows = await tx
            .delete(sprints)
            .where(
              and(
                eq(sprints.id, sprintId),
                eq(sprints.projectId, projectId),
                eq(sprints.workspaceId, workspaceId),
              ),
            )
            .returning();
          return rows[0] ?? null;
        });
      },
      /**
       * planned -> active, enforcing ONE active sprint per project.
       * The project row is locked as the mutex anchor so two concurrent
       * starts serialize (plan.md §7.3).
       */
      async start(projectId: string, sprintId: string): Promise<SprintTransition> {
        return db.transaction(async (tx) => {
          await tx
            .select({ id: projects.id })
            .from(projects)
            .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)))
            .for('update');
          const sprintRows = await tx
            .select()
            .from(sprints)
            .where(
              and(
                eq(sprints.id, sprintId),
                eq(sprints.projectId, projectId),
                eq(sprints.workspaceId, workspaceId),
              ),
            )
            .limit(1);
          const sprint = sprintRows[0];
          if (!sprint) return { kind: 'not_found' };
          if (sprint.status !== 'planned') return { kind: 'bad_state', sprint };
          const activeRows = await tx
            .select()
            .from(sprints)
            .where(
              and(
                eq(sprints.workspaceId, workspaceId),
                eq(sprints.projectId, projectId),
                eq(sprints.status, 'active'),
              ),
            )
            .limit(1);
          const active = activeRows[0];
          if (active) return { kind: 'active_exists', active };
          const updated = await tx
            .update(sprints)
            .set({ status: 'active', updatedAt: new Date() })
            .where(eq(sprints.id, sprintId))
            .returning();
          const row = updated[0];
          if (!row) throw new Error('sprint start returned no row');
          return { kind: 'ok', sprint: row };
        });
      },
      /**
       * active -> completed; unfinished tasks move to `moveToSprintId`
       * (another non-completed sprint of the SAME project) or the backlog.
       */
      async complete(
        projectId: string,
        sprintId: string,
        moveToSprintId: string | null,
      ): Promise<SprintTransition> {
        return db.transaction(async (tx) => {
          const sprintRows = await tx
            .select()
            .from(sprints)
            .where(
              and(
                eq(sprints.id, sprintId),
                eq(sprints.projectId, projectId),
                eq(sprints.workspaceId, workspaceId),
              ),
            )
            .limit(1);
          const sprint = sprintRows[0];
          if (!sprint) return { kind: 'not_found' };
          if (sprint.status !== 'active') return { kind: 'bad_state', sprint };

          if (moveToSprintId !== null) {
            if (moveToSprintId === sprintId) return { kind: 'invalid_target' };
            const targetRows = await tx
              .select()
              .from(sprints)
              .where(
                and(
                  eq(sprints.id, moveToSprintId),
                  eq(sprints.projectId, projectId),
                  eq(sprints.workspaceId, workspaceId),
                ),
              )
              .limit(1);
            const target = targetRows[0];
            if (!target || target.status === 'completed') return { kind: 'invalid_target' };
          }

          const moved = await tx
            .update(tasks)
            .set({ sprintId: moveToSprintId, updatedAt: new Date() })
            .where(
              and(
                projectTaskGuard(projectId),
                eq(tasks.sprintId, sprintId),
                notInArray(tasks.status, ['done', 'wontdo']),
              ),
            )
            .returning({ id: tasks.id });

          const updated = await tx
            .update(sprints)
            .set({ status: 'completed', updatedAt: new Date() })
            .where(eq(sprints.id, sprintId))
            .returning();
          const row = updated[0];
          if (!row) throw new Error('sprint complete returned no row');
          return { kind: 'ok', sprint: row, movedTaskIds: moved.map((m) => m.id) };
        });
      },
    },

    // ------------------------------------------------------------------
    // Project labels (shared, project-scoped "epics" — NOT personal tags)
    // ------------------------------------------------------------------
    labels: {
      async forProject(projectId: string) {
        return db
          .select()
          .from(projectLabels)
          .where(labelGuard(projectId))
          .orderBy(asc(projectLabels.sortOrder), asc(projectLabels.createdAt));
      },
      async byId(projectId: string, labelId: string) {
        const rows = await db
          .select()
          .from(projectLabels)
          .where(and(eq(projectLabels.id, labelId), labelGuard(projectId)))
          .limit(1);
        return rows[0] ?? null;
      },
      async create(projectId: string, values: { name: string; color?: string | undefined }) {
        const maxRows = await db
          .select({ max: sql<number | null>`max(${projectLabels.sortOrder})` })
          .from(projectLabels)
          .where(labelGuard(projectId));
        const rows = await db
          .insert(projectLabels)
          .values({
            name: values.name,
            color: values.color ?? null,
            sortOrder: (maxRows[0]?.max ?? 0) + 1,
            projectId,
            workspaceId,
          })
          .returning();
        const row = rows[0];
        if (!row) throw new Error('project label insert returned no row');
        return row;
      },
      async update(
        projectId: string,
        labelId: string,
        patch: Partial<Pick<ProjectLabelRow, 'name' | 'color' | 'sortOrder'>>,
      ) {
        const rows = await db
          .update(projectLabels)
          .set(patch)
          .where(and(eq(projectLabels.id, labelId), labelGuard(projectId)))
          .returning();
        return rows[0] ?? null;
      },
      /** Delete a label; its tasks survive with projectLabelId = null (FK set null). */
      async remove(projectId: string, labelId: string) {
        const rows = await db
          .delete(projectLabels)
          .where(and(eq(projectLabels.id, labelId), labelGuard(projectId)))
          .returning();
        return rows[0] ?? null;
      },
    },

    // ------------------------------------------------------------------
    // Project tasks (board + backlog + timeline)
    // ------------------------------------------------------------------
    tasks: {
      /**
       * sprintId: string = that sprint; null = backlog; undefined = all.
       * Only TOP-LEVEL tasks are returned (children are excluded via
       * isNull(parentTaskId)); each row carries its subtasks + counts.
       */
      async forProject(projectId: string, sprintId?: string | null): Promise<TaskViewEntry[]> {
        const rows = await db
          .select()
          .from(tasks)
          .where(
            and(
              projectTaskGuard(projectId),
              isNull(tasks.parentTaskId),
              sprintId === undefined
                ? undefined
                : sprintId === null
                  ? isNull(tasks.sprintId)
                  : eq(tasks.sprintId, sprintId),
            ),
          )
          .orderBy(asc(tasks.sortOrder), asc(tasks.createdAt));
        return withAssignees(await withSubtasks(rows));
      },
      /** Single task (board detail panel) enriched with its subtasks + counts. */
      async byId(projectId: string, taskId: string): Promise<TaskViewEntry | null> {
        const rows = await db
          .select()
          .from(tasks)
          .where(and(eq(tasks.id, taskId), projectTaskGuard(projectId)))
          .limit(1);
        const row = rows[0];
        if (!row) return null;
        const [enriched] = await withAssignees(await withSubtasks([row]));
        return enriched ?? null;
      },
      /** Any (non-deleted) task in the workspace + its list owner if personal. */
      async anyByIdWithListOwner(taskId: string) {
        const rows = await db
          .select({ task: tasks, listOwnerId: lists.ownerUserId })
          .from(tasks)
          .leftJoin(lists, eq(tasks.listId, lists.id))
          .where(
            and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId), isNull(tasks.deletedAt)),
          )
          .limit(1);
        return rows[0] ?? null;
      },
      async create(
        projectId: string,
        values: {
          title: string;
          descriptionMd?: string | undefined;
          priority?: TaskRow['priority'] | undefined;
          status?: TaskStatus | undefined;
          sprintId?: string | null | undefined;
          projectLabelId?: string | null | undefined;
          assigneeId?: string | null | undefined;
          /** Additional assignees beyond the primary (primary is always included). */
          assigneeIds?: string[] | undefined;
          estimatePoints?: number | null | undefined;
          dueAt?: Date | null | undefined;
          startAt?: Date | null | undefined;
          parentTaskId?: string | null | undefined;
          sortOrder: number;
          createdBy: string;
        },
      ) {
        if (values.parentTaskId != null) {
          // Project tasks live with listId: null — validate the parent against
          // that home (same workspace + same project, single-level).
          await assertValidParent(db, values.parentTaskId, {
            workspaceId,
            listId: null,
            projectId,
          });
        }
        if (values.projectLabelId != null) {
          await assertValidProjectLabel(db, values.projectLabelId, projectId);
        }
        const { assigneeIds, ...taskValues } = values;
        const fullAssigneeSet = [
          ...new Set([...(assigneeIds ?? []), ...(taskValues.assigneeId ? [taskValues.assigneeId] : [])]),
        ];
        const row = await db.transaction(async (tx) => {
          const rows = await tx
            .insert(tasks)
            .values({
              ...taskValues,
              parentTaskId: taskValues.parentTaskId ?? null,
              projectLabelId: taskValues.projectLabelId ?? null,
              // scoping + XOR home are forced here — never taken from the caller
              workspaceId,
              projectId,
              listId: null,
              completedAt:
                taskValues.status === 'done' || taskValues.status === 'wontdo' ? new Date() : null,
            })
            .returning();
          const inserted = rows[0];
          if (!inserted) throw new Error('task insert returned no row');
          if (fullAssigneeSet.length > 0) {
            await tx
              .insert(taskAssignees)
              .values(fullAssigneeSet.map((userId) => ({ taskId: inserted.id, userId, workspaceId })))
              .onConflictDoNothing();
          }
          return inserted;
        });
        return { ...row, assigneeIds: fullAssigneeSet };
      },
      /** Replace this task's full assignee set (primary included); demotes the primary if dropped. */
      async replaceAssignees(taskId: string, userIds: string[]): Promise<void> {
        await replaceAssignees(taskId, userIds);
      },
      /** Set the primary assignee; also adds them to the full assignee set (invariant). */
      async setPrimaryAssignee(
        projectId: string,
        taskId: string,
        userId: string | null,
      ): Promise<TaskRow | null> {
        return setPrimaryAssignee(projectId, taskId, userId);
      },
      async update(
        projectId: string,
        taskId: string,
        patch: Partial<
          Pick<
            TaskRow,
            | 'title'
            | 'descriptionMd'
            | 'priority'
            | 'status'
            | 'estimatePoints'
            | 'durationMinutes'
            | 'dueAt'
            | 'startAt'
            | 'sortOrder'
            | 'sprintId'
            | 'projectLabelId'
            | 'completedAt'
            | 'parentTaskId'
          >
        >,
      ) {
        // Primary assignment goes through setPrimaryAssignee (keeps the
        // task_assignees invariant); it is deliberately not part of this patch.
        if (patch.parentTaskId !== undefined && patch.parentTaskId !== null) {
          if (patch.parentTaskId === taskId) {
            throw new DomainError(400, 'invalid_request', 'A task cannot be its own parent');
          }
          // A task that already has children cannot itself become a child.
          const kids = await db
            .select({ one: sql`1` })
            .from(tasks)
            .where(and(eq(tasks.parentTaskId, taskId), isNull(tasks.deletedAt)))
            .limit(1);
          if (kids[0]) {
            throw new DomainError(400, 'invalid_request', 'A parent task cannot become a subtask');
          }
          // Project tasks live with listId: null.
          await assertValidParent(db, patch.parentTaskId, {
            workspaceId,
            listId: null,
            projectId,
          });
        }
        // Explicit null clears the label; a non-null id must be same-project.
        if (patch.projectLabelId !== undefined && patch.projectLabelId !== null) {
          await assertValidProjectLabel(db, patch.projectLabelId, projectId);
        }
        const rows = await db
          .update(tasks)
          .set({ ...patch, updatedAt: new Date() })
          .where(and(eq(tasks.id, taskId), projectTaskGuard(projectId)))
          .returning();
        const row = rows[0];
        if (!row) return null;
        const [enriched] = await withAssignees([row]);
        return enriched ?? null;
      },
      /** Next sort_order for appending to the project board/backlog. */
      async nextSortOrder(projectId: string) {
        const rows = await db
          .select({ max: sql<number | null>`max(${tasks.sortOrder})` })
          .from(tasks)
          .where(projectTaskGuard(projectId));
        return (rows[0]?.max ?? 0) + 1;
      },
      /**
       * Per-assignee × status counts + points for the board header. A task
       * with N assignees contributes to N rows (once per assignee) — a
       * shared task is meant to show up on everyone's workload, not just the
       * primary's. Tasks with no assignees fall into the null bucket.
       */
      async workload(projectId: string, sprintId?: string | null) {
        return db
          .select({
            assigneeId: taskAssignees.userId,
            status: tasks.status,
            count: sql<number>`count(*)::int`,
            points: sql<number>`coalesce(sum(${tasks.estimatePoints}), 0)::float`,
          })
          .from(tasks)
          .leftJoin(taskAssignees, eq(taskAssignees.taskId, tasks.id))
          .where(
            and(
              projectTaskGuard(projectId),
              sprintId === undefined
                ? undefined
                : sprintId === null
                  ? isNull(tasks.sprintId)
                  : eq(tasks.sprintId, sprintId),
            ),
          )
          .groupBy(taskAssignees.userId, tasks.status);
      },
    },

    // ------------------------------------------------------------------
    // Comments
    // ------------------------------------------------------------------
    comments: {
      async forTask(taskId: string) {
        return db
          .select({
            id: comments.id,
            taskId: comments.taskId,
            authorId: comments.authorId,
            authorName: users.displayName,
            authorEmail: users.email,
            bodyMd: comments.bodyMd,
            createdAt: comments.createdAt,
          })
          .from(comments)
          .innerJoin(users, eq(comments.authorId, users.id))
          .where(and(eq(comments.taskId, taskId), eq(comments.workspaceId, workspaceId)))
          .orderBy(asc(comments.createdAt));
      },
      async create(values: { taskId: string; authorId: string; bodyMd: string }) {
        const rows = await db
          .insert(comments)
          .values({ ...values, workspaceId })
          .returning();
        const row = rows[0];
        if (!row) throw new Error('comment insert returned no row');
        return row;
      },
    },

    // ------------------------------------------------------------------
    // Activity (feed filters on meta->>'projectId' — writers must set it)
    // ------------------------------------------------------------------
    activity: {
      async add(entry: ActivityInput) {
        await db.insert(activityLog).values({
          workspaceId,
          entityType: entry.entityType,
          entityId: entry.entityId,
          actorId: entry.actorId,
          action: entry.action,
          meta: entry.meta ?? {},
        });
      },
      async forProject(projectId: string, limit = 50, before?: Date) {
        return db
          .select({
            id: activityLog.id,
            entityType: activityLog.entityType,
            entityId: activityLog.entityId,
            actorId: activityLog.actorId,
            actorName: users.displayName,
            actorEmail: users.email,
            action: activityLog.action,
            meta: activityLog.meta,
            createdAt: activityLog.createdAt,
          })
          .from(activityLog)
          .leftJoin(users, eq(activityLog.actorId, users.id))
          .where(
            and(
              eq(activityLog.workspaceId, workspaceId),
              sql`${activityLog.meta}->>'projectId' = ${projectId}`,
              before ? lt(activityLog.createdAt, before) : undefined,
            ),
          )
          .orderBy(desc(activityLog.createdAt))
          .limit(limit);
      },
    },

    // ------------------------------------------------------------------
    // Task dependencies (timeline connectors)
    // ------------------------------------------------------------------
    dependencies: {
      async forTasks(taskIds: string[]) {
        if (taskIds.length === 0) return [];
        return db
          .select({
            predecessorTaskId: taskDependencies.predecessorTaskId,
            successorTaskId: taskDependencies.successorTaskId,
          })
          .from(taskDependencies)
          .where(
            and(
              eq(taskDependencies.workspaceId, workspaceId),
              inArray(taskDependencies.predecessorTaskId, taskIds),
              inArray(taskDependencies.successorTaskId, taskIds),
            ),
          );
      },
      async exists(predecessorTaskId: string, successorTaskId: string) {
        const rows = await db
          .select({ p: taskDependencies.predecessorTaskId })
          .from(taskDependencies)
          .where(
            and(
              eq(taskDependencies.workspaceId, workspaceId),
              eq(taskDependencies.predecessorTaskId, predecessorTaskId),
              eq(taskDependencies.successorTaskId, successorTaskId),
            ),
          )
          .limit(1);
        return rows.length > 0;
      },
      async add(predecessorTaskId: string, successorTaskId: string) {
        const rows = await db
          .insert(taskDependencies)
          .values({ workspaceId, predecessorTaskId, successorTaskId })
          .onConflictDoNothing()
          .returning();
        return rows[0] ?? null; // null => already exists
      },
      async remove(predecessorTaskId: string, successorTaskId: string) {
        const rows = await db
          .delete(taskDependencies)
          .where(
            and(
              eq(taskDependencies.workspaceId, workspaceId),
              eq(taskDependencies.predecessorTaskId, predecessorTaskId),
              eq(taskDependencies.successorTaskId, successorTaskId),
            ),
          )
          .returning();
        return rows.length > 0;
      },
    },

    // ------------------------------------------------------------------
    // Notifications (assignments + mentions)
    // ------------------------------------------------------------------
    notifications: {
      async create(values: { userId: string; type: string; payload: Record<string, unknown> }) {
        const rows = await db
          .insert(notifications)
          .values({ ...values, workspaceId })
          .returning();
        const row = rows[0];
        if (!row) throw new Error('notification insert returned no row');
        return row;
      },
    },
  };
}
