/**
 * /v1/projects/:id/labels CRUD — shared, project-scoped labels (epic-style).
 *
 * Listing is open to any project viewer; all mutation is behind
 * `project.labels.manage` (lead | global_admin). Assigning an EXISTING label
 * to a task is a task edit (`task.editInProject`), handled in board.ts.
 *
 * NOTE: these are NOT personal `tags` (owner-scoped, deliberately absent from
 * project UI) — a separate, shared concept.
 */
import { Hono } from 'hono';
import { createProjectLabelInput, updateProjectLabelInput } from '@flowtick/shared';
import { publishEvent } from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import type { AppDeps, AppEnv } from '../../types';
import { assertUuid, loadProject, requireCan, type AppContext } from './context';

/** Postgres 23505, whether raw or wrapped by drizzle's DrizzleQueryError. */
function isUniqueViolation(err: unknown): boolean {
  for (let cur: unknown = err, depth = 0; cur != null && depth < 4; depth++) {
    if (typeof cur === 'object' && (cur as { code?: string }).code === '23505') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

export function labelRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const publishProjectUpdated = (c: AppContext, projectId: string) =>
    publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'project.updated',
      entity: 'project',
      entityId: projectId,
    });

  // GET /v1/projects/:id/labels — any project viewer
  app.get('/projects/:id/labels', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const labels = await ctx.scope.labels.forProject(ctx.project.id);
    return c.json({ labels });
  });

  // POST /v1/projects/:id/labels — lead | global_admin
  app.post('/projects/:id/labels', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'project.labels.manage', ctx.resource());
    const input = await parseBody(c, createProjectLabelInput);
    let label;
    try {
      label = await ctx.scope.labels.create(ctx.project.id, input);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError(409, 'conflict', `A label named "${input.name}" already exists`);
      }
      throw err;
    }
    await ctx.scope.activity.add({
      entityType: 'project_label',
      entityId: label.id,
      actorId: c.get('user').id,
      action: 'project.label_created',
      meta: { projectId: ctx.project.id, name: label.name },
    });
    await publishProjectUpdated(c, ctx.project.id);
    return c.json({ label }, 201);
  });

  // PATCH /v1/projects/:id/labels/:labelId — rename/recolor/reorder
  app.patch('/projects/:id/labels/:labelId', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'project.labels.manage', ctx.resource());
    const labelId = assertUuid(c.req.param('labelId'), 'Project label');
    const input = await parseBody(c, updateProjectLabelInput);
    let label;
    try {
      label = await ctx.scope.labels.update(ctx.project.id, labelId, input);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError(409, 'conflict', `A label named "${input.name}" already exists`);
      }
      throw err;
    }
    if (!label) throw new ApiError(404, 'not_found', 'Project label not found');
    await ctx.scope.activity.add({
      entityType: 'project_label',
      entityId: label.id,
      actorId: c.get('user').id,
      action: 'project.label_updated',
      meta: { projectId: ctx.project.id, changed: Object.keys(input) },
    });
    await publishProjectUpdated(c, ctx.project.id);
    return c.json({ label });
  });

  // DELETE /v1/projects/:id/labels/:labelId — tasks survive, unlabeled (FK set null)
  app.delete('/projects/:id/labels/:labelId', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'project.labels.manage', ctx.resource());
    const labelId = assertUuid(c.req.param('labelId'), 'Project label');
    const removed = await ctx.scope.labels.remove(ctx.project.id, labelId);
    if (!removed) throw new ApiError(404, 'not_found', 'Project label not found');
    await ctx.scope.activity.add({
      entityType: 'project_label',
      entityId: labelId,
      actorId: c.get('user').id,
      action: 'project.label_deleted',
      meta: { projectId: ctx.project.id, name: removed.name },
    });
    await publishProjectUpdated(c, ctx.project.id);
    return c.body(null, 204);
  });

  return app;
}
