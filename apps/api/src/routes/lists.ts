/**
 * Minimal owner-scoped lists surface for Phase 1 (full CRUD arrives with
 * Phase 2). Exists to exercise the personal-privacy isolation contract and
 * to give the frontend the Inbox.
 */
import { Hono } from 'hono';
import { createListInput } from '@flowtick/shared';
import { publishEvent } from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import type { AppDeps, AppEnv } from '../types';

export function listRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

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
    const input = await parseBody(c, createListInput);
    const list = await c.get('scoped').lists.create(input);
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'list.created',
      entity: 'list',
      entityId: list.id,
    });
    return c.json({ list }, 201);
  });

  return app;
}
