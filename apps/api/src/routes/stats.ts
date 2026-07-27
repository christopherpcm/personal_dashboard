/**
 * Phase 6 stats endpoints (plan.md §9/§11):
 *
 *   GET  /v1/stats/personal?from&to&tzOffsetMinutes     caller-scoped KPIs
 *   POST /v1/stats/refresh                              on-demand rollup (this workspace)
 *   GET  /v1/projects/:id/kpis?from&to&sprint&tz...     project KPIs (member-gated)
 *
 * Live values are computed in packages/db (SQL + reconstruction); the cached
 * scalars from stats_rollups ride along as `cached` so dashboards can show
 * the rollup age. Routes stay thin: parse -> gate -> compute -> json.
 */
import { Hono } from 'hono';
import {
  personalStatsQuery,
  projectKpisQuery,
  type PersonalStats,
  type ProjectKpis,
} from '@flowtick/shared';
import {
  computePersonalStats,
  computeProjectKpis,
  computeWorkspaceRollups,
  defaultPersonalRange,
  projectScopeKey,
  readRollupCache,
  userScopeKey,
  withAdvisoryLock,
} from '@flowtick/db';
import { ApiError } from '../errors';
import { requirePermission } from '../middleware/workspace';
import type { AppDeps, AppEnv } from '../types';
import { parseQuery } from './queryParse';
import { assertUuid, loadProject } from './projects/context';

/** Advisory-lock name for the on-demand refresh — per-workspace so two
 * tenants never serialize behind each other (idempotent upserts make a
 * cron/refresh overlap harmless). */
const refreshLockName = (workspaceId: string) => `stats-refresh:${workspaceId}`;

function parseRange(
  fromRaw: string | undefined,
  toRaw: string | undefined,
  tzOffsetMinutes: number,
): { from: Date; to: Date } {
  const fallback = defaultPersonalRange(new Date(), tzOffsetMinutes);
  const to = toRaw ? new Date(toRaw) : fallback.to;
  const from = fromRaw ? new Date(fromRaw) : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
  if (from.getTime() > to.getTime()) {
    throw new ApiError(400, 'invalid_request', 'from must be <= to');
  }
  return { from, to };
}

export function statsRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/stats/personal — visible to self only (plan.md §9)
  app.get('/stats/personal', async (c) => {
    const q = parseQuery(c, personalStatsQuery);
    const workspaceId = c.get('workspaceId');
    const userId = c.get('user').id;
    const { from, to } = q.from || q.to
      ? parseRange(q.from, q.to, q.tzOffsetMinutes)
      : defaultPersonalRange(new Date(), q.tzOffsetMinutes);

    const [core, cached] = await Promise.all([
      computePersonalStats(deps.db, workspaceId, userId, {
        from,
        to,
        tzOffsetMinutes: q.tzOffsetMinutes,
      }),
      readRollupCache(deps.db, workspaceId, userScopeKey(userId)),
    ]);
    const stats: PersonalStats = { ...core, cached };
    return c.json({ stats });
  });

  // POST /v1/stats/refresh — recompute this workspace's rollups on demand.
  // Audit L-2: workspace-wide recompute is an administrative action, not
  // something any member should be able to trigger. (The advisory lock already
  // prevents pile-up; this is about who gets to ask.)
  app.post('/stats/refresh', requirePermission('workspace.manageSettings'), async (c) => {
    const workspaceId = c.get('workspaceId');
    const result = await withAdvisoryLock(deps.sql, refreshLockName(workspaceId), () =>
      computeWorkspaceRollups(deps.db, workspaceId),
    );
    // ran=false -> another refresh is already in flight; that run's output
    // is equivalent, so report it as refreshed-elsewhere rather than an error.
    return c.json({ refreshed: result.ran, written: result.result ?? 0 });
  });

  // GET /v1/projects/:id/kpis — project-member gated (404 for non-members)
  app.get('/projects/:id/kpis', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const q = parseQuery(c, projectKpisQuery);

    // resolve the sprint: explicit ?sprint= id, else the active one, else null
    let sprint = null;
    if (q.sprint !== undefined) {
      assertUuid(q.sprint, 'Sprint');
      sprint = await ctx.scope.sprints.byId(ctx.project.id, q.sprint);
      if (!sprint) throw new ApiError(404, 'not_found', 'Sprint not found');
    } else {
      sprint = await ctx.scope.sprints.activeForProject(ctx.project.id);
    }

    // default range: the sprint window when it has dates, else trailing 28d
    let from: Date;
    let to: Date;
    if (q.from || q.to) {
      ({ from, to } = parseRange(q.from, q.to, q.tzOffsetMinutes));
    } else if (sprint?.startDate && sprint.endDate) {
      from = new Date(`${sprint.startDate}T00:00:00.000Z`);
      const end = new Date(`${sprint.endDate}T23:59:59.999Z`);
      const now = new Date();
      to = end > now ? now : end;
      if (from > to) to = from; // sprint entirely in the future
    } else {
      const now = new Date();
      to = now;
      from = new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000);
    }

    const workspaceId = c.get('workspaceId');
    const [core, cached] = await Promise.all([
      computeProjectKpis(deps.db, workspaceId, ctx.project.id, {
        from,
        to,
        tzOffsetMinutes: q.tzOffsetMinutes,
        sprint: sprint
          ? {
              id: sprint.id,
              name: sprint.name,
              startDate: sprint.startDate,
              endDate: sprint.endDate,
              status: sprint.status,
            }
          : null,
      }),
      readRollupCache(deps.db, workspaceId, projectScopeKey(ctx.project.id)),
    ]);
    const kpis: ProjectKpis = { ...core, cached };
    return c.json({ kpis });
  });

  return app;
}
