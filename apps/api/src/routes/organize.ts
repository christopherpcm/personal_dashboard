/**
 * Owner-scoped organization CRUD (plan.md §6.2): /v1/folders, /v1/tags
 * (nested), /v1/filters (custom smart lists). Lists live in ./lists.ts.
 */
import { Hono } from 'hono';
import {
  can,
  createFilterInput,
  createFolderInput,
  createTagInput,
  updateFilterInput,
  updateFolderInput,
  updateTagInput,
} from '@flowtick/shared';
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

export function organizeRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const publish = (
    c: Context<AppEnv>,
    entity: 'folder' | 'tag' | 'filter',
    type: 'created' | 'updated' | 'deleted',
    id: string,
  ) =>
    publishEvent(deps.sql, c.get('workspaceId'), {
      type: `${entity}.${type}`,
      entity,
      entityId: id,
    });

  // Folders -------------------------------------------------------------------

  app.get('/folders', async (c) => {
    return c.json({ folders: await repoFor(deps, c).folders.all() });
  });

  app.post('/folders', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, createFolderInput);
    const folder = await repoFor(deps, c).folders.create(input.name);
    await publish(c, 'folder', 'created', folder.id);
    return c.json({ folder }, 201);
  });

  app.patch('/folders/:id', async (c) => {
    assertCanManage(c);
    const patch = await parseBody(c, updateFolderInput);
    const folder = await repoFor(deps, c).folders.update(c.req.param('id'), patch);
    await publish(c, 'folder', 'updated', folder.id);
    return c.json({ folder });
  });

  app.delete('/folders/:id', async (c) => {
    assertCanManage(c);
    await repoFor(deps, c).folders.remove(c.req.param('id'));
    await publish(c, 'folder', 'deleted', c.req.param('id'));
    return c.body(null, 204);
  });

  // Tags (nested) ---------------------------------------------------------------

  app.get('/tags', async (c) => {
    return c.json({ tags: await repoFor(deps, c).tags.all() });
  });

  app.post('/tags', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, createTagInput);
    const { tag, existed } = await repoFor(deps, c).tags.create(input);
    if (!existed) await publish(c, 'tag', 'created', tag.id);
    return c.json({ tag }, existed ? 200 : 201);
  });

  app.patch('/tags/:id', async (c) => {
    assertCanManage(c);
    const patch = await parseBody(c, updateTagInput);
    const tag = await repoFor(deps, c).tags.update(c.req.param('id'), patch);
    await publish(c, 'tag', 'updated', tag.id);
    return c.json({ tag });
  });

  app.delete('/tags/:id', async (c) => {
    assertCanManage(c);
    await repoFor(deps, c).tags.remove(c.req.param('id'));
    await publish(c, 'tag', 'deleted', c.req.param('id'));
    return c.body(null, 204);
  });

  // Filters (custom smart lists) -------------------------------------------------

  app.get('/filters', async (c) => {
    return c.json({ filters: await repoFor(deps, c).filters.all() });
  });

  app.post('/filters', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, createFilterInput);
    const filter = await repoFor(deps, c).filters.create(input);
    await publish(c, 'filter', 'created', filter.id);
    return c.json({ filter }, 201);
  });

  app.patch('/filters/:id', async (c) => {
    assertCanManage(c);
    const patch = await parseBody(c, updateFilterInput);
    const filter = await repoFor(deps, c).filters.update(c.req.param('id'), patch);
    await publish(c, 'filter', 'updated', filter.id);
    return c.json({ filter });
  });

  app.delete('/filters/:id', async (c) => {
    assertCanManage(c);
    await repoFor(deps, c).filters.remove(c.req.param('id'));
    await publish(c, 'filter', 'deleted', c.req.param('id'));
    return c.body(null, 204);
  });

  return app;
}
