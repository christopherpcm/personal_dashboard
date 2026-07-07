/**
 * /v1/lists — full owner-scoped CRUD (plan.md §6.2). Personal entities:
 * every query injects workspace_id AND owner_user_id, so another user's list
 * is indistinguishable from a nonexistent one (404).
 */
import { Hono } from 'hono';
import { can, createListInput, reorderInput, updateListInput } from '@flowtick/shared';
import { organizeRepo, publishEvent, type OrganizeRepo } from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import type { AppDeps, AppEnv } from '../types';
import type { Context } from 'hono';

function repoFor(deps: Pick<AppDeps, 'db'>, c: Context<AppEnv>): OrganizeRepo {
  return organizeRepo(deps.db, {
    workspaceId: c.get('workspaceId'),
    userId: c.get('user').id,
    role: c.get('role'),
  });
}

function assertCanManage(c: Context<AppEnv>): void {
  if (!can(c.get('role'), 'personal.manage', { isOwner: true })) {
    throw new ApiError(403, 'forbidden', 'Requires permission: personal.manage');
  }
}

export function listRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const publish = (c: Context<AppEnv>, type: 'created' | 'updated' | 'deleted', id: string) =>
    publishEvent(deps.sql, c.get('workspaceId'), { type: `list.${type}`, entity: 'list', entityId: id });

  // GET /v1/lists — only the caller's own lists (owner_user_id injected)
  app.get('/lists', async (c) => {
    const lists = await c.get('scoped').lists.all();
    return c.json({ lists });
  });

  // GET /v1/lists/:id — someone else's list is indistinguishable from absent
  app.get('/lists/:id', async (c) => {
    const list = await c.get('scoped').lists.byId(c.req.param('id'));
    if (!list) {
      throw new ApiError(404, 'not_found', 'List not found');
    }
    return c.json({ list });
  });

  // POST /v1/lists
  app.post('/lists', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, createListInput);
    const list = await repoFor(deps, c).lists.create(input);
    await publish(c, 'created', list.id);
    return c.json({ list }, 201);
  });

  // PATCH /v1/lists/:id — rename / color / emoji / folder / view mode
  app.patch('/lists/:id', async (c) => {
    assertCanManage(c);
    const patch = await parseBody(c, updateListInput);
    const list = await repoFor(deps, c).lists.update(c.req.param('id'), patch);
    await publish(c, 'updated', list.id);
    return c.json({ list });
  });

  // DELETE /v1/lists/:id — soft delete; the list's tasks land in the Trash
  app.delete('/lists/:id', async (c) => {
    assertCanManage(c);
    const list = await repoFor(deps, c).lists.remove(c.req.param('id'));
    await publish(c, 'deleted', list.id);
    return c.json({ list });
  });

  // POST /v1/lists/:id/reorder — midpoint insertion (plan.md §4)
  app.post('/lists/:id/reorder', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, reorderInput);
    const list = await repoFor(deps, c).lists.reorder(c.req.param('id'), input);
    await publish(c, 'updated', list.id);
    return c.json({ list });
  });

  return app;
}
