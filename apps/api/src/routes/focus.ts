/**
 * /v1/focus — owner-private focus records + stats (plan.md §6.7).
 * All data access goes through the user-scoped focusDb (workspace_id +
 * user_id injected on every query). Task/habit links are validated against
 * what the caller can actually see (read-only checks; no task code touched).
 */
import { Hono, type Context } from 'hono';
import { createFocusInput, focusListQuery, focusStatsQuery } from '@flowtick/shared';
import { focusDb, type FocusDb } from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import { parseQuery } from './queryParse';
import type { AppDeps, AppEnv } from '../types';

const DEFAULT_WINDOW_DAYS = 30;

export function focusRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  /** User-scoped query surface for the caller (workspace + user injected). */
  const scoped = (c: Context<AppEnv>): FocusDb =>
    focusDb(deps.db, c.get('workspaceId'), c.get('user').id);

  // POST /v1/focus — record a finished/abandoned session
  app.post('/focus', async (c) => {
    const fdb = scoped(c);
    const input = await parseBody(c, createFocusInput);

    if (input.taskId && !(await fdb.canLinkTask(input.taskId))) {
      throw new ApiError(404, 'not_found', 'Linked task not found');
    }
    if (input.habitId && !(await fdb.canLinkHabit(input.habitId))) {
      throw new ApiError(404, 'not_found', 'Linked habit not found');
    }

    const record = await fdb.create({
      type: input.type,
      startedAt: new Date(input.startedAt),
      durationSec: input.durationSec,
      completed: input.completed,
      taskId: input.taskId ?? null,
      habitId: input.habitId ?? null,
    });
    return c.json({ record }, 201);
  });

  // GET /v1/focus?from&to&limit — newest first
  app.get('/focus', async (c) => {
    const q = parseQuery(c, focusListQuery);
    const records = await scoped(c).list({
      from: q.from ? new Date(q.from) : undefined,
      to: q.to ? new Date(q.to) : undefined,
      limit: q.limit,
    });
    return c.json({ records });
  });

  // GET /v1/focus/stats?from&to&bucket=day|week|month&tzOffsetMinutes
  app.get('/focus/stats', async (c) => {
    const q = parseQuery(c, focusStatsQuery);
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from
      ? new Date(q.from)
      : new Date(to.getTime() - DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    if (from.getTime() > to.getTime()) {
      throw new ApiError(400, 'invalid_request', 'from must be <= to');
    }
    const stats = await scoped(c).stats({
      from,
      to,
      bucket: q.bucket,
      tzOffsetMinutes: q.tzOffsetMinutes,
    });
    return c.json({ stats });
  });

  return app;
}
