/**
 * /v1/projects/:id/sprints CRUD + lifecycle (plan.md §7.3):
 * planned -> active -> completed, ONE active sprint per project enforced.
 * All mutation behind `sprint.manage` (lead | global_admin).
 */
import { Hono } from 'hono';
import { completeSprintInput, createSprintInput, updateSprintInput } from '@flowtick/shared';
import { publishEvent } from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import type { AppDeps, AppEnv } from '../../types';
import { assertUuid, loadProject, requireCan } from './context';

export function sprintRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/projects/:id/sprints
  app.get('/projects/:id/sprints', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const sprints = await ctx.scope.sprints.forProject(ctx.project.id);
    return c.json({ sprints });
  });

  // POST /v1/projects/:id/sprints
  app.post('/projects/:id/sprints', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'sprint.manage', ctx.resource());
    const input = await parseBody(c, createSprintInput);
    const sprint = await ctx.scope.sprints.create(ctx.project.id, input);
    await ctx.scope.activity.add({
      entityType: 'sprint',
      entityId: sprint.id,
      actorId: c.get('user').id,
      action: 'sprint.created',
      meta: { projectId: ctx.project.id, name: sprint.name },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'sprint.created',
      entity: 'sprint',
      entityId: sprint.id,
    });
    return c.json({ sprint }, 201);
  });

  // PATCH /v1/projects/:id/sprints/:sprintId — name/goal/dates (not status)
  app.patch('/projects/:id/sprints/:sprintId', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'sprint.manage', ctx.resource());
    const sprintId = assertUuid(c.req.param('sprintId'), 'Sprint');
    const input = await parseBody(c, updateSprintInput);
    const sprint = await ctx.scope.sprints.update(ctx.project.id, sprintId, input);
    if (!sprint) throw new ApiError(404, 'not_found', 'Sprint not found');
    await ctx.scope.activity.add({
      entityType: 'sprint',
      entityId: sprint.id,
      actorId: c.get('user').id,
      action: 'sprint.updated',
      meta: { projectId: ctx.project.id, changed: Object.keys(input) },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'sprint.updated',
      entity: 'sprint',
      entityId: sprint.id,
    });
    return c.json({ sprint });
  });

  // DELETE /v1/projects/:id/sprints/:sprintId — not while active; tasks -> backlog
  app.delete('/projects/:id/sprints/:sprintId', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'sprint.manage', ctx.resource());
    const sprintId = assertUuid(c.req.param('sprintId'), 'Sprint');
    const existing = await ctx.scope.sprints.byId(ctx.project.id, sprintId);
    if (!existing) throw new ApiError(404, 'not_found', 'Sprint not found');
    if (existing.status === 'active') {
      throw new ApiError(409, 'conflict', 'Complete the sprint before deleting it');
    }
    await ctx.scope.sprints.delete(ctx.project.id, sprintId);
    await ctx.scope.activity.add({
      entityType: 'sprint',
      entityId: sprintId,
      actorId: c.get('user').id,
      action: 'sprint.deleted',
      meta: { projectId: ctx.project.id, name: existing.name },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'sprint.deleted',
      entity: 'sprint',
      entityId: sprintId,
    });
    return c.body(null, 204);
  });

  // POST /v1/projects/:id/sprints/:sprintId/start — planned -> active
  app.post('/projects/:id/sprints/:sprintId/start', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'sprint.manage', ctx.resource());
    const sprintId = assertUuid(c.req.param('sprintId'), 'Sprint');
    const result = await ctx.scope.sprints.start(ctx.project.id, sprintId);
    switch (result.kind) {
      case 'not_found':
        throw new ApiError(404, 'not_found', 'Sprint not found');
      case 'bad_state':
        throw new ApiError(409, 'conflict', `Only planned sprints can start (this one is ${result.sprint.status})`);
      case 'active_exists':
        throw new ApiError(
          409,
          'conflict',
          `Sprint "${result.active.name}" is already active — complete it first`,
        );
      case 'invalid_target':
        throw new ApiError(400, 'invalid_request', 'Invalid sprint transition');
      case 'ok':
        break;
    }
    await ctx.scope.activity.add({
      entityType: 'sprint',
      entityId: sprintId,
      actorId: c.get('user').id,
      action: 'sprint.started',
      meta: { projectId: ctx.project.id, name: result.sprint.name },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'sprint.updated',
      entity: 'sprint',
      entityId: sprintId,
    });
    return c.json({ sprint: result.sprint });
  });

  // POST /v1/projects/:id/sprints/:sprintId/complete — active -> completed;
  // unfinished tasks -> {moveTo: 'backlog' | <sprintId>}
  app.post('/projects/:id/sprints/:sprintId/complete', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'sprint.manage', ctx.resource());
    const sprintId = assertUuid(c.req.param('sprintId'), 'Sprint');
    // body is optional — default {moveTo: 'backlog'}
    const raw = await c.req.text();
    let parsed: unknown = {};
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new ApiError(400, 'invalid_request', 'Request body must be valid JSON');
      }
    }
    const input = completeSprintInput.parse(parsed);
    const moveTo = input.moveTo === 'backlog' ? null : input.moveTo;
    const result = await ctx.scope.sprints.complete(ctx.project.id, sprintId, moveTo);
    switch (result.kind) {
      case 'not_found':
        throw new ApiError(404, 'not_found', 'Sprint not found');
      case 'bad_state':
        throw new ApiError(
          409,
          'conflict',
          `Only active sprints can complete (this one is ${result.sprint.status})`,
        );
      case 'invalid_target':
        throw new ApiError(400, 'invalid_request', 'moveTo must be "backlog" or a non-completed sprint of this project');
      case 'active_exists':
        throw new ApiError(409, 'conflict', 'Invalid sprint transition');
      case 'ok':
        break;
    }
    await ctx.scope.activity.add({
      entityType: 'sprint',
      entityId: sprintId,
      actorId: c.get('user').id,
      action: 'sprint.completed',
      meta: {
        projectId: ctx.project.id,
        name: result.sprint.name,
        movedTasks: result.movedTaskIds?.length ?? 0,
        movedTo: input.moveTo,
      },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'sprint.updated',
      entity: 'sprint',
      entityId: sprintId,
    });
    return c.json({ sprint: result.sprint, movedTaskIds: result.movedTaskIds ?? [] });
  });

  return app;
}
