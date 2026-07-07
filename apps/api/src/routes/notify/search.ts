/**
 * Global search (plan.md §6.8 / §11): GET /v1/search?q=&limit=
 * ILIKE across task titles/descriptions + comments, STRICTLY scoped to what
 * the caller can see (personal = owner only, project = members + admin).
 */
import { Hono } from 'hono';
import { searchQueryInput } from '@flowtick/shared';
import { searchVisible } from '@flowtick/db';
import { ApiError } from '../../errors';
import type { AppDeps, AppEnv } from '../../types';

export function searchRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/search?q=&limit=
  app.get('/search', async (c) => {
    const parsed = searchQueryInput.safeParse({
      q: c.req.query('q') ?? '',
      limit: c.req.query('limit') ?? undefined,
    });
    if (!parsed.success) {
      throw new ApiError(400, 'invalid_request', 'q is required (1-200 chars)');
    }
    const results = await searchVisible(
      deps.db,
      {
        workspaceId: c.get('workspaceId'),
        userId: c.get('user').id,
        role: c.get('role'),
      },
      parsed.data.q,
      parsed.data.limit,
    );
    return c.json(results);
  });

  return app;
}
