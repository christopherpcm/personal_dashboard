/**
 * Wave 3 "data-features" surface (owned by the data-features wave):
 *   GET    /v1/tasks/:id/time-spent   caller's own focused time on a task
 *   GET    /v1/task-templates         owner-scoped template list
 *   GET    /v1/task-templates/:id
 *   POST   /v1/task-templates
 *   PATCH  /v1/task-templates/:id
 *   DELETE /v1/task-templates/:id
 *
 * Templates are personal entities (plan.md §4/§5): the templatesDb repo injects
 * workspace_id + owner_user_id on every query, so a foreign/absent template is a
 * 404. Time-spent is visibility-guarded through taskRepo (a task the caller
 * cannot see is a 404) and sums only the caller's own owner-private focus rows.
 */
import { Hono, type Context } from 'hono';
import { can, createTaskTemplateInput, updateTaskTemplateInput } from '@flowtick/shared';
import { focusDb, taskRepo, templatesDb, type TemplatesDb } from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import type { AppDeps, AppEnv } from '../types';

/** Personal-data gate (plan.md §5): row-level ownership is enforced in SQL. */
function assertCanManage(c: Context<AppEnv>): void {
  if (!can(c.get('role'), 'personal.manage', { isOwner: true })) {
    throw new ApiError(403, 'forbidden', 'Requires permission: personal.manage');
  }
}

export function dataFeatureRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const templates = (c: Context<AppEnv>): TemplatesDb =>
    templatesDb(deps.db, c.get('workspaceId'), c.get('user').id);

  // GET /v1/tasks/:id/time-spent — { totalSec, sessions } across focus records
  app.get('/tasks/:id/time-spent', async (c) => {
    const repo = taskRepo(deps.db, {
      workspaceId: c.get('workspaceId'),
      userId: c.get('user').id,
      role: c.get('role'),
    });
    const task = await repo.byId(c.req.param('id'));
    if (!task) throw new ApiError(404, 'not_found', 'Task not found');
    const fdb = focusDb(deps.db, c.get('workspaceId'), c.get('user').id);
    const timeSpent = await fdb.timeSpentOnTask(task.id);
    return c.json({ timeSpent });
  });

  // Task templates (owner-scoped CRUD) --------------------------------------

  app.get('/task-templates', async (c) => c.json({ templates: await templates(c).all() }));

  app.get('/task-templates/:id', async (c) => {
    const template = await templates(c).byId(c.req.param('id'));
    if (!template) throw new ApiError(404, 'not_found', 'Template not found');
    return c.json({ template });
  });

  app.post('/task-templates', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, createTaskTemplateInput);
    const template = await templates(c).create(input);
    return c.json({ template }, 201);
  });

  app.patch('/task-templates/:id', async (c) => {
    assertCanManage(c);
    const patch = await parseBody(c, updateTaskTemplateInput);
    const template = await templates(c).update(c.req.param('id'), patch);
    if (!template) throw new ApiError(404, 'not_found', 'Template not found');
    return c.json({ template });
  });

  app.delete('/task-templates/:id', async (c) => {
    assertCanManage(c);
    const removed = await templates(c).remove(c.req.param('id'));
    if (!removed) throw new ApiError(404, 'not_found', 'Template not found');
    return c.body(null, 204);
  });

  return app;
}
