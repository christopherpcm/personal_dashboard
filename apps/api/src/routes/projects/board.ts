/**
 * Sprint board + backlog + project-task endpoints (plan.md §7.2–§7.4):
 *
 *   GET  /v1/projects/:id/board?sprint=<id>   tasks grouped by fixed status
 *   POST /v1/projects/:id/board/move          drag: status/order/sprint/assignee
 *   GET  /v1/projects/:id/backlog             project tasks with no sprint
 *   POST /v1/projects/:id/tasks               project-scoped task creation
 *   PATCH /v1/projects/:id/tasks/:taskId      field edits
 *   POST /v1/projects/:id/tasks/:taskId/assign   assignment (members only)
 *   POST /v1/projects/:id/tasks/:taskId/sprint   add/remove task-to-sprint
 *   GET  /v1/projects/:id/workload?sprint=<id>   per-assignee × status counts
 */
import { Hono } from 'hono';
import {
  assignTaskInput,
  boardMoveInput,
  createProjectTaskInput,
  setTaskAssigneesInput,
  setTaskSprintInput,
  updateProjectTaskInput,
  TASK_STATUSES,
  type TaskStatus,
  type WorkloadRowWire,
} from '@flowtick/shared';
import {
  publishEvent,
  type ProjectsScope,
  type SprintRow,
  type TaskRow,
  type TaskViewEntry,
} from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import { sendPushToUser } from '../../notify/pushService';
import { sendEmailToUser } from '../../notify/emailService';
import { renderAssignedEmail } from '../../notify/emailTemplates';
import { signUnsubscribeToken } from '../../notify/unsubscribeToken';
import type { AppDeps, AppEnv } from '../../types';
import {
  assertUuid,
  completedAtFor,
  loadProject,
  requireCan,
  taskResource,
  type AppContext,
  type ProjectRequestCtx,
} from './context';

/** Resolve the `?sprint=` query: explicit sprint id, or the active sprint. */
async function resolveSprint(
  scope: ProjectsScope,
  projectId: string,
  sprintParam: string | undefined,
): Promise<SprintRow | null> {
  if (sprintParam === undefined) return scope.sprints.activeForProject(projectId);
  assertUuid(sprintParam, 'Sprint');
  const sprint = await scope.sprints.byId(projectId, sprintParam);
  if (!sprint) throw new ApiError(404, 'not_found', 'Sprint not found');
  return sprint;
}

/** Validate an incoming sprint target for a task (must be same project, not completed). */
async function assertSprintTarget(
  scope: ProjectsScope,
  projectId: string,
  sprintId: string,
): Promise<SprintRow> {
  assertUuid(sprintId, 'Sprint');
  const sprint = await scope.sprints.byId(projectId, sprintId);
  if (!sprint) throw new ApiError(404, 'not_found', 'Sprint not found');
  if (sprint.status === 'completed') {
    throw new ApiError(400, 'invalid_request', 'Cannot move tasks into a completed sprint');
  }
  return sprint;
}

/** Assignment guard: project members only (or null to unassign). */
async function assertAssignable(
  scope: ProjectsScope,
  projectId: string,
  assigneeId: string | null,
): Promise<void> {
  if (assigneeId === null) return;
  if (!(await scope.members.isMember(projectId, assigneeId))) {
    throw new ApiError(400, 'invalid_request', 'Assignee must be a member of this project');
  }
}

/** Same guard as assertAssignable, for a full assignee-id set. */
async function assertAllAssignable(
  scope: ProjectsScope,
  projectId: string,
  assigneeIds: string[],
): Promise<void> {
  for (const id of assigneeIds) {
    await assertAssignable(scope, projectId, id);
  }
}

/** Assignment side effects: activity + notification + events (plan.md §7.2). */
async function recordAssignment(
  deps: AppDeps,
  c: AppContext,
  ctx: ProjectRequestCtx,
  task: TaskRow,
  assigneeId: string | null,
): Promise<void> {
  const actorId = c.get('user').id;
  await ctx.scope.activity.add({
    entityType: 'task',
    entityId: task.id,
    actorId,
    action: assigneeId === null ? 'task.unassigned' : 'task.assigned',
    meta: { projectId: ctx.project.id, assigneeId, title: task.title },
  });
  if (assigneeId !== null && assigneeId !== actorId) {
    const notification = await ctx.scope.notifications.create({
      userId: assigneeId,
      type: 'task.assigned',
      payload: {
        taskId: task.id,
        projectId: ctx.project.id,
        projectKey: ctx.project.key,
        title: task.title,
        byUserId: actorId,
      },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'notification.created',
      entity: 'notification',
      entityId: notification.id,
      // RT-4: assignment notification is for the assignee alone.
      audienceUserId: assigneeId,
    });
    // Push + email are best-effort: a delivery failure must never 500 the
    // assignment (both services are also internally no-throw, but the guard
    // keeps that contract local). appUrl resolves like notifyJobs (§6.5).
    try {
      const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
      const taskPath = `/project/${ctx.project.id}`;
      const actor = c.get('user');
      await sendPushToUser(deps.db, assigneeId, {
        title: 'Task assigned to you',
        body: task.title,
        url: taskPath,
        tag: `assigned-${task.id}`,
      });
      await sendEmailToUser(deps.db, assigneeId, {
        ...renderAssignedEmail({
          taskTitle: task.title,
          assignerName: actor.displayName ?? actor.email,
          projectName: ctx.project.name,
          appUrl,
          taskPath,
          unsubscribeUrl: `${appUrl}/v1/notify/unsubscribe?token=${signUnsubscribeToken(assigneeId, 'assignments')}`,
        }),
        category: 'assignments',
      });
    } catch (err) {
      console.error('[assign] push/email delivery failed:', err);
    }
  }
}

/**
 * Full-set assignment diff (used by the multi-assignee /assignees endpoint):
 * newly added ids get the same activity+notification+push+email treatment as
 * a single assign; ids dropped from the set get an activity entry only — no
 * notification, matching how a plain unassign already behaves.
 */
async function recordAssigneesDiff(
  deps: AppDeps,
  c: AppContext,
  ctx: ProjectRequestCtx,
  task: TaskRow,
  beforeIds: string[],
  afterIds: string[],
): Promise<void> {
  const beforeSet = new Set(beforeIds);
  const afterSet = new Set(afterIds);
  const removed = beforeIds.filter((id) => !afterSet.has(id));
  const added = afterIds.filter((id) => !beforeSet.has(id));

  const actorId = c.get('user').id;
  for (const assigneeId of removed) {
    await ctx.scope.activity.add({
      entityType: 'task',
      entityId: task.id,
      actorId,
      action: 'task.unassigned',
      meta: { projectId: ctx.project.id, assigneeId, title: task.title },
    });
  }
  for (const assigneeId of added) {
    await recordAssignment(deps, c, ctx, task, assigneeId);
  }
}

function publishTaskEvent(
  deps: AppDeps,
  c: AppContext,
  action: 'created' | 'updated' | 'deleted',
  taskId: string,
) {
  return publishEvent(deps.sql, c.get('workspaceId'), {
    type: `task.${action}`,
    entity: 'task',
    entityId: taskId,
  });
}

export function boardRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/projects/:id/board?sprint=<id>
  app.get('/projects/:id/board', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const sprint = await resolveSprint(ctx.scope, ctx.project.id, c.req.query('sprint'));
    const tasks = sprint ? await ctx.scope.tasks.forProject(ctx.project.id, sprint.id) : [];
    const columns = Object.fromEntries(
      TASK_STATUSES.map((s) => [s, [] as TaskViewEntry[]]),
    ) as Record<TaskStatus, TaskViewEntry[]>;
    for (const task of tasks) columns[task.status].push(task);
    return c.json({ sprint, columns });
  });

  // POST /v1/projects/:id/board/move
  app.post('/projects/:id/board/move', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const input = await parseBody(c, boardMoveInput);
    const task = await ctx.scope.tasks.byId(ctx.project.id, input.taskId);
    if (!task) throw new ApiError(404, 'not_found', 'Task not found');

    const userId = c.get('user').id;
    requireCan(c, 'task.editInProject', taskResource(ctx, task, userId));

    const toSprintId = input.toSprintId;
    const sprintChanges = toSprintId !== undefined && toSprintId !== task.sprintId;
    if (sprintChanges) {
      requireCan(c, 'sprint.manage', ctx.resource());
      if (toSprintId !== null && toSprintId !== undefined) {
        await assertSprintTarget(ctx.scope, ctx.project.id, toSprintId);
      }
    }
    const assigneeChanges = input.assigneeId !== undefined && input.assigneeId !== task.assigneeId;
    if (assigneeChanges) {
      requireCan(c, 'task.assign', ctx.resource());
      await assertAssignable(ctx.scope, ctx.project.id, input.assigneeId ?? null);
    }

    let updated = await ctx.scope.tasks.update(ctx.project.id, task.id, {
      status: input.toStatus,
      sortOrder: input.toSortOrder,
      completedAt: completedAtFor(task.status, input.toStatus, task.completedAt),
      ...(sprintChanges ? { sprintId: input.toSprintId } : {}),
    });
    if (!updated) throw new ApiError(404, 'not_found', 'Task not found');
    if (assigneeChanges) {
      const withPrimary = await ctx.scope.tasks.setPrimaryAssignee(
        ctx.project.id,
        task.id,
        input.assigneeId ?? null,
      );
      if (withPrimary) updated = withPrimary;
    }

    await ctx.scope.activity.add({
      entityType: 'task',
      entityId: task.id,
      actorId: userId,
      action: 'task.moved',
      meta: {
        projectId: ctx.project.id,
        title: task.title,
        from: { status: task.status, sprintId: task.sprintId, sortOrder: task.sortOrder },
        to: { status: updated.status, sprintId: updated.sprintId, sortOrder: updated.sortOrder },
      },
    });
    if (assigneeChanges) {
      await recordAssignment(deps, c, ctx, updated, input.assigneeId ?? null);
    }
    await publishTaskEvent(deps, c, 'updated', task.id);
    return c.json({ task: updated });
  });

  // GET /v1/projects/:id/backlog — project tasks with no sprint
  app.get('/projects/:id/backlog', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const tasks = await ctx.scope.tasks.forProject(ctx.project.id, null);
    return c.json({ tasks });
  });

  // POST /v1/projects/:id/tasks — project-scoped creation (list XOR project)
  app.post('/projects/:id/tasks', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'task.createInProject', ctx.resource());
    const input = await parseBody(c, createProjectTaskInput);
    const userId = c.get('user').id;

    if (input.sprintId !== undefined && input.sprintId !== null) {
      await assertSprintTarget(ctx.scope, ctx.project.id, input.sprintId);
    }
    const assigneeId = input.assigneeId ?? null;
    const assigneeIds = input.assigneeIds ?? [];
    if (assigneeId !== null || assigneeIds.length > 0) {
      requireCan(c, 'task.assign', ctx.resource());
      await assertAssignable(ctx.scope, ctx.project.id, assigneeId);
      await assertAllAssignable(ctx.scope, ctx.project.id, assigneeIds);
    }

    const task = await ctx.scope.tasks.create(ctx.project.id, {
      title: input.title,
      descriptionMd: input.descriptionMd,
      priority: input.priority,
      status: input.status,
      parentTaskId: input.parentTaskId ?? null,
      sprintId: input.sprintId ?? null,
      projectLabelId: input.projectLabelId ?? null,
      assigneeId,
      assigneeIds,
      estimatePoints: input.estimatePoints,
      dueAt: input.dueAt != null ? new Date(input.dueAt) : null,
      startAt: input.startAt != null ? new Date(input.startAt) : null,
      sortOrder: await ctx.scope.tasks.nextSortOrder(ctx.project.id),
      createdBy: userId,
    });

    await ctx.scope.activity.add({
      entityType: 'task',
      entityId: task.id,
      actorId: userId,
      action: 'task.created',
      meta: { projectId: ctx.project.id, title: task.title, sprintId: task.sprintId },
    });
    if (assigneeId !== null) {
      await recordAssignment(deps, c, ctx, task, assigneeId);
    }
    await publishTaskEvent(deps, c, 'created', task.id);
    return c.json({ task }, 201);
  });

  // GET /v1/projects/:id/tasks/:taskId — single task (panel refresh). The row
  // from the repo already carries its subtasks + counts (single-level), so the
  // board detail panel reaches parity with the personal DetailPanel.
  app.get('/projects/:id/tasks/:taskId', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const taskId = assertUuid(c.req.param('taskId'), 'Task');
    const task = await ctx.scope.tasks.byId(ctx.project.id, taskId);
    if (!task) throw new ApiError(404, 'not_found', 'Task not found');
    return c.json({ task });
  });

  // PATCH /v1/projects/:id/tasks/:taskId — field edits
  app.patch('/projects/:id/tasks/:taskId', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const taskId = assertUuid(c.req.param('taskId'), 'Task');
    const task = await ctx.scope.tasks.byId(ctx.project.id, taskId);
    if (!task) throw new ApiError(404, 'not_found', 'Task not found');
    const userId = c.get('user').id;
    requireCan(c, 'task.editInProject', taskResource(ctx, task, userId));

    const input = await parseBody(c, updateProjectTaskInput);
    const updated = await ctx.scope.tasks.update(ctx.project.id, taskId, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.descriptionMd !== undefined ? { descriptionMd: input.descriptionMd } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.estimatePoints !== undefined ? { estimatePoints: input.estimatePoints } : {}),
      ...(input.durationMinutes !== undefined ? { durationMinutes: input.durationMinutes } : {}),
      // Setting a label is a task edit (task.editInProject above), NOT
      // project.labels.manage. The same-project invariant is enforced by the
      // repo guard (assertValidProjectLabel): 404 missing / 400 wrong project.
      ...(input.projectLabelId !== undefined ? { projectLabelId: input.projectLabelId } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      ...(input.dueAt !== undefined
        ? { dueAt: input.dueAt === null ? null : new Date(input.dueAt) }
        : {}),
      ...(input.startAt !== undefined
        ? { startAt: input.startAt === null ? null : new Date(input.startAt) }
        : {}),
      ...(input.status !== undefined
        ? {
            status: input.status,
            completedAt: completedAtFor(task.status, input.status, task.completedAt),
          }
        : {}),
    });
    if (!updated) throw new ApiError(404, 'not_found', 'Task not found');

    await ctx.scope.activity.add({
      entityType: 'task',
      entityId: taskId,
      actorId: userId,
      action: 'task.updated',
      meta: { projectId: ctx.project.id, title: updated.title, changed: Object.keys(input) },
    });
    await publishTaskEvent(deps, c, 'updated', taskId);
    return c.json({ task: updated });
  });

  // POST /v1/projects/:id/tasks/:taskId/assign — {assigneeId: string|null}
  app.post('/projects/:id/tasks/:taskId/assign', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const taskId = assertUuid(c.req.param('taskId'), 'Task');
    const task = await ctx.scope.tasks.byId(ctx.project.id, taskId);
    if (!task) throw new ApiError(404, 'not_found', 'Task not found');
    requireCan(c, 'task.assign', ctx.resource());
    const input = await parseBody(c, assignTaskInput);
    await assertAssignable(ctx.scope, ctx.project.id, input.assigneeId);

    const updated = await ctx.scope.tasks.setPrimaryAssignee(ctx.project.id, taskId, input.assigneeId);
    if (!updated) throw new ApiError(404, 'not_found', 'Task not found');
    await recordAssignment(deps, c, ctx, updated, input.assigneeId);
    await publishTaskEvent(deps, c, 'updated', taskId);
    return c.json({ task: updated });
  });

  // POST /v1/projects/:id/tasks/:taskId/assignees — {assigneeIds: string[]}
  // Replaces the FULL assignee set (members only). Drops the primary from
  // `assigneeId` if it's no longer in the set (see setPrimaryAssignee/
  // replaceAssignees invariant in projectsDb.ts).
  app.post('/projects/:id/tasks/:taskId/assignees', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const taskId = assertUuid(c.req.param('taskId'), 'Task');
    const task = await ctx.scope.tasks.byId(ctx.project.id, taskId);
    if (!task) throw new ApiError(404, 'not_found', 'Task not found');
    requireCan(c, 'task.assign', ctx.resource());
    const input = await parseBody(c, setTaskAssigneesInput);
    await assertAllAssignable(ctx.scope, ctx.project.id, input.assigneeIds);

    const beforeIds = task.assigneeIds ?? [];
    await ctx.scope.tasks.replaceAssignees(taskId, input.assigneeIds);
    const updated = await ctx.scope.tasks.byId(ctx.project.id, taskId);
    if (!updated) throw new ApiError(404, 'not_found', 'Task not found');

    await recordAssigneesDiff(deps, c, ctx, updated, beforeIds, input.assigneeIds);
    await publishTaskEvent(deps, c, 'updated', taskId);
    return c.json({ task: updated });
  });

  // POST /v1/projects/:id/tasks/:taskId/sprint — {sprintId: uuid|null}
  app.post('/projects/:id/tasks/:taskId/sprint', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const taskId = assertUuid(c.req.param('taskId'), 'Task');
    const task = await ctx.scope.tasks.byId(ctx.project.id, taskId);
    if (!task) throw new ApiError(404, 'not_found', 'Task not found');
    requireCan(c, 'sprint.manage', ctx.resource());
    const input = await parseBody(c, setTaskSprintInput);
    if (input.sprintId !== null) {
      await assertSprintTarget(ctx.scope, ctx.project.id, input.sprintId);
    }

    const updated = await ctx.scope.tasks.update(ctx.project.id, taskId, {
      sprintId: input.sprintId,
    });
    if (!updated) throw new ApiError(404, 'not_found', 'Task not found');
    await ctx.scope.activity.add({
      entityType: 'task',
      entityId: taskId,
      actorId: c.get('user').id,
      action: 'task.sprint_changed',
      meta: {
        projectId: ctx.project.id,
        title: updated.title,
        from: task.sprintId,
        to: input.sprintId,
      },
    });
    await publishTaskEvent(deps, c, 'updated', taskId);
    return c.json({ task: updated });
  });

  // GET /v1/projects/:id/workload?sprint=<id> — board-header summary
  app.get('/projects/:id/workload', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const sprintParam = c.req.query('sprint');
    const sprint = await resolveSprint(ctx.scope, ctx.project.id, sprintParam);
    // no sprint selected/active -> whole project
    const rows = await ctx.scope.tasks.workload(ctx.project.id, sprint ? sprint.id : undefined);

    const byAssignee = new Map<string | null, WorkloadRowWire>();
    for (const row of rows) {
      let entry = byAssignee.get(row.assigneeId);
      if (!entry) {
        entry = {
          assigneeId: row.assigneeId,
          byStatus: Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<
            TaskStatus,
            number
          >,
          total: 0,
          points: 0,
        };
        byAssignee.set(row.assigneeId, entry);
      }
      entry.byStatus[row.status] += row.count;
      entry.total += row.count;
      entry.points += row.points;
    }
    return c.json({ sprint, workload: [...byAssignee.values()] });
  });

  return app;
}
