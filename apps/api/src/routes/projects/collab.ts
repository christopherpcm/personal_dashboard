/**
 * Collaboration surface (plan.md §7.5 + timeline data §7.4):
 *
 *   GET/POST /v1/tasks/:id/comments             visible per task visibility
 *   GET  /v1/projects/:id/activity              per-project activity feed
 *   GET  /v1/projects/:id/timeline?sprint=<id>  tasks + dependency rows
 *   POST /v1/projects/:id/dependencies          add connector
 *   DELETE /v1/projects/:id/dependencies/:predecessorId/:successorId
 *
 * Comment visibility follows the task (plan.md §4): project tasks -> project
 * members (+ global_admin); personal-list tasks -> the list owner only.
 * @mentions of workspace members who can see the task -> notifications rows.
 */
import { Hono } from 'hono';
import { createCommentInput, createDependencyInput, parseMentions } from '@flowtick/shared';
import { publishEvent, type TaskRow } from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import { sendPushToUser } from '../../notify/pushService';
import { sendEmailToUser } from '../../notify/emailService';
import { renderMentionEmail } from '../../notify/emailTemplates';
import { signUnsubscribeToken } from '../../notify/unsubscribeToken';
import type { AppDeps, AppEnv } from '../../types';
import {
  assertUuid,
  loadProject,
  pscope,
  requireCan,
  type AppContext,
  type ProjectRequestCtx,
} from './context';

export interface VisibleTask {
  task: TaskRow;
  /** Set when the task lives in a project (null for personal-list tasks). */
  projectCtx: ProjectRequestCtx | null;
}

/**
 * Load a task the caller is allowed to SEE; anything else is a 404.
 * Project tasks -> project visibility; personal tasks -> owner only.
 * Exported for reuse by the reminders routes (same visibility rule).
 */
export async function loadVisibleTask(
  deps: Pick<AppDeps, 'db'>,
  c: AppContext,
  taskId: string,
): Promise<VisibleTask> {
  assertUuid(taskId, 'Task');
  const scope = pscope(deps, c);
  const row = await scope.tasks.anyByIdWithListOwner(taskId);
  if (!row) throw new ApiError(404, 'not_found', 'Task not found');
  if (row.task.projectId) {
    const projectCtx = await loadProject(deps, c, row.task.projectId);
    return { task: row.task, projectCtx };
  }
  if (row.listOwnerId !== c.get('user').id) {
    throw new ApiError(404, 'not_found', 'Task not found');
  }
  return { task: row.task, projectCtx: null };
}

export function collabRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/tasks/:id/comments
  app.get('/tasks/:id/comments', async (c) => {
    const { task } = await loadVisibleTask(deps, c, c.req.param('id'));
    const comments = await pscope(deps, c).comments.forTask(task.id);
    return c.json({ comments });
  });

  // POST /v1/tasks/:id/comments — comment + @mention notifications
  app.post('/tasks/:id/comments', async (c) => {
    const { task, projectCtx } = await loadVisibleTask(deps, c, c.req.param('id'));
    if (projectCtx) {
      requireCan(c, 'task.comment', projectCtx.resource());
    }
    const input = await parseBody(c, createCommentInput);
    const user = c.get('user');
    const scope = projectCtx?.scope ?? pscope(deps, c);

    const comment = await scope.comments.create({
      taskId: task.id,
      authorId: user.id,
      bodyMd: input.bodyMd,
    });

    // @mentions: match workspace members, notify those who can SEE the task
    // (project members for project tasks; nobody else sees a personal task).
    const wsMembers = await scope.members.workspaceMembers();
    const mentioned = parseMentions(input.bodyMd, wsMembers);
    const notified: string[] = [];
    for (const userId of mentioned) {
      if (userId === user.id) continue;
      if (!projectCtx) continue; // personal task: only the owner can see it
      const canSee =
        wsMembers.find((m) => m.userId === userId)?.role === 'global_admin' ||
        (await scope.members.isMember(projectCtx.project.id, userId));
      if (!canSee) continue;
      const notification = await scope.notifications.create({
        userId,
        type: 'mention',
        payload: {
          taskId: task.id,
          commentId: comment.id,
          projectId: task.projectId,
          byUserId: user.id,
          title: task.title,
        },
      });
      notified.push(userId);
      await publishEvent(deps.sql, c.get('workspaceId'), {
        type: 'notification.created',
        entity: 'notification',
        entityId: notification.id,
        // RT-4: only the mentioned user should learn they were mentioned.
        audienceUserId: userId,
      });
      // Push + email are best-effort: a delivery failure must never 500 the
      // comment POST (both services are also internally no-throw, but the
      // guard keeps that contract local). appUrl resolves like board.ts (§6.5).
      try {
        const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
        const taskPath = `/project/${task.projectId}`;
        await sendPushToUser(deps.db, userId, {
          title: 'You were mentioned',
          body: task.title,
          url: taskPath,
          tag: `mention-${comment.id}`,
        });
        await sendEmailToUser(deps.db, userId, {
          ...renderMentionEmail({
            taskTitle: task.title,
            mentionerName: user.displayName ?? user.email,
            commentSnippet: input.bodyMd,
            appUrl,
            taskPath,
            unsubscribeUrl: `${appUrl}/v1/notify/unsubscribe?token=${signUnsubscribeToken(userId, 'mentions')}`,
          }),
          category: 'mentions',
        });
      } catch (err) {
        console.error('[mention] push/email delivery failed:', err);
      }
    }

    await scope.activity.add({
      entityType: 'task',
      entityId: task.id,
      actorId: user.id,
      action: 'comment.created',
      meta: {
        ...(task.projectId ? { projectId: task.projectId } : {}),
        commentId: comment.id,
        title: task.title,
        mentioned: notified,
      },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'comment.created',
      entity: 'comment',
      entityId: comment.id,
    });
    // Seam fix: match the GET list shape (authorName/authorEmail included).
    return c.json(
      {
        comment: {
          id: comment.id,
          taskId: comment.taskId,
          authorId: comment.authorId,
          authorName: user.displayName,
          authorEmail: user.email,
          bodyMd: comment.bodyMd,
          createdAt: comment.createdAt,
        },
      },
      201,
    );
  });

  // GET /v1/projects/:id/activity?limit=&before=
  app.get('/projects/:id/activity', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const limitRaw = Number(c.req.query('limit') ?? '50');
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 50;
    const beforeRaw = c.req.query('before');
    const before = beforeRaw ? new Date(beforeRaw) : undefined;
    if (before && Number.isNaN(before.getTime())) {
      throw new ApiError(400, 'invalid_request', 'before must be an ISO datetime');
    }
    const activity = await ctx.scope.activity.forProject(ctx.project.id, limit, before);
    return c.json({ activity });
  });

  // GET /v1/projects/:id/timeline?sprint=<id> — Gantt-lite data (UI later wave)
  app.get('/projects/:id/timeline', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const sprintParam = c.req.query('sprint');
    if (sprintParam !== undefined) {
      assertUuid(sprintParam, 'Sprint');
      const sprint = await ctx.scope.sprints.byId(ctx.project.id, sprintParam);
      if (!sprint) throw new ApiError(404, 'not_found', 'Sprint not found');
    }
    const tasks = await ctx.scope.tasks.forProject(ctx.project.id, sprintParam);
    const dependencies = await ctx.scope.dependencies.forTasks(tasks.map((t) => t.id));
    return c.json({ tasks, dependencies });
  });

  // POST /v1/projects/:id/dependencies
  app.post('/projects/:id/dependencies', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'task.dependencies.manage', ctx.resource());
    const input = await parseBody(c, createDependencyInput);
    if (input.predecessorTaskId === input.successorTaskId) {
      throw new ApiError(400, 'invalid_request', 'A task cannot depend on itself');
    }
    const [pred, succ] = await Promise.all([
      ctx.scope.tasks.byId(ctx.project.id, input.predecessorTaskId),
      ctx.scope.tasks.byId(ctx.project.id, input.successorTaskId),
    ]);
    if (!pred || !succ) throw new ApiError(404, 'not_found', 'Task not found in this project');
    if (await ctx.scope.dependencies.exists(input.successorTaskId, input.predecessorTaskId)) {
      throw new ApiError(409, 'conflict', 'The reverse dependency already exists');
    }

    const added = await ctx.scope.dependencies.add(
      input.predecessorTaskId,
      input.successorTaskId,
    );
    if (added) {
      await ctx.scope.activity.add({
        entityType: 'task',
        entityId: input.successorTaskId,
        actorId: c.get('user').id,
        action: 'dependency.added',
        meta: {
          projectId: ctx.project.id,
          predecessorTaskId: input.predecessorTaskId,
          successorTaskId: input.successorTaskId,
        },
      });
      await publishEvent(deps.sql, c.get('workspaceId'), {
        type: 'task.updated',
        entity: 'task',
        entityId: input.successorTaskId,
      });
    }
    return c.json(
      {
        dependency: {
          predecessorTaskId: input.predecessorTaskId,
          successorTaskId: input.successorTaskId,
        },
      },
      added ? 201 : 200,
    );
  });

  // DELETE /v1/projects/:id/dependencies/:predecessorId/:successorId
  app.delete('/projects/:id/dependencies/:predecessorId/:successorId', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'task.dependencies.manage', ctx.resource());
    const predecessorId = assertUuid(c.req.param('predecessorId'), 'Dependency');
    const successorId = assertUuid(c.req.param('successorId'), 'Dependency');
    // Audit L-1: confirm BOTH endpoints live in the project named in the path.
    // Without this a member of project A could pass A's id in the path but task
    // ids from project B and delete B's connector. The sibling POST handler
    // already does exactly this check.
    const [pred, succ] = await Promise.all([
      ctx.scope.tasks.byId(ctx.project.id, predecessorId),
      ctx.scope.tasks.byId(ctx.project.id, successorId),
    ]);
    if (!pred || !succ) throw new ApiError(404, 'not_found', 'Dependency not found');
    const removed = await ctx.scope.dependencies.remove(predecessorId, successorId);
    if (!removed) throw new ApiError(404, 'not_found', 'Dependency not found');
    await ctx.scope.activity.add({
      entityType: 'task',
      entityId: successorId,
      actorId: c.get('user').id,
      action: 'dependency.removed',
      meta: {
        projectId: ctx.project.id,
        predecessorTaskId: predecessorId,
        successorTaskId: successorId,
      },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'task.updated',
      entity: 'task',
      entityId: successorId,
    });
    return c.body(null, 204);
  });

  return app;
}
