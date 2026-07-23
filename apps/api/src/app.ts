import { Hono } from 'hono';
import { envelope, onError } from './errors';
import { authMiddleware } from './middleware/auth';
import { workspaceGate } from './middleware/workspace';
import { bootstrapRoutes } from './routes/bootstrap';
import { calendarSyncCallbackRoute } from './routes/calendarSync/callback';
import { calendarSyncRoutes } from './routes/calendarSync';
import { dataFeatureRoutes } from './routes/dataFeatures';
import { devLoginRoutes } from './routes/devLogin';
import { eventStreamRoute, eventTicketRoutes } from './routes/events';
import { listRoutes } from './routes/lists';
import { notifyRoutes } from './routes/notify';
import { unsubscribeRoute } from './routes/notify/unsubscribe';
import { phase5Routes } from './routes/phase5';
import { projectRoutes } from './routes/projects';
import { scheduleRoutes } from './routes/schedule';
import { statsRoutes } from './routes/stats';
import { taskDomainRoutes } from './routes/taskDomain';
import { workspaceAdminRoutes } from './routes/workspaceAdmin';
import { mountStaticFrontend } from './static';
import type { AppDeps } from './types';

/**
 * Assemble the hono app. Route classes (plan.md §5/§11):
 *  1. /healthz — public, DB ping.
 *  2. /v1/dev/login — dev only (never registered in production -> 404).
 *  3. /v1/events — ticket auth (EventSource cannot send headers).
 *  4. bootstrap routes — JWT only: /v1/me, /v1/workspaces (GET/POST).
 *  5. everything else — JWT + X-Workspace-Id membership gate (403 without).
 *  6. static frontend + SPA fallback, only if the web build exists.
 */
export function createApp(deps: AppDeps): Hono<import('./types').AppEnv> {
  const app = new Hono<import('./types').AppEnv>();

  app.onError(onError);
  app.notFound((c) => c.json(envelope('not_found', 'Route not found'), 404));

  // 1. health (DB ping)
  app.get('/healthz', async (c) => {
    try {
      await deps.sql`select 1`;
      return c.json({ ok: true });
    } catch {
      return c.json(envelope('internal', 'database unreachable'), 503);
    }
  });

  // 2. dev login — registered ONLY outside production; explicit 404 in prod
  if (!deps.isProd) {
    app.route('/v1', devLoginRoutes(deps));
  } else {
    app.post('/v1/dev/login', (c) =>
      c.json(envelope('not_found', 'Not available in production'), 404),
    );
  }

  // 3. SSE stream (single-use ticket auth)
  app.route('/v1', eventStreamRoute(deps));

  // 3b. Calendar-sync OAuth callback — state-authenticated (no Bearer token),
  // so it must sit OUTSIDE the auth middleware like the SSE stream.
  app.route('/v1', calendarSyncCallbackRoute(deps));

  // 3c. Email unsubscribe — token-authenticated (email footer link, no Bearer
  // token), so it also sits OUTSIDE the auth middleware.
  app.route('/v1', unsubscribeRoute(deps));

  // 4 + 5. authenticated API
  const v1 = new Hono<import('./types').AppEnv>();
  v1.use('*', authMiddleware(deps));
  // bootstrap-exempt routes terminate before the gate runs
  v1.route('/', bootstrapRoutes(deps));
  // the isolation gate for everything registered after it
  v1.use('*', workspaceGate(deps));
  v1.route('/', workspaceAdminRoutes(deps));
  v1.route('/', listRoutes(deps));
  v1.route('/', phase5Routes(deps));
  v1.route('/', taskDomainRoutes(deps));
  v1.route('/', dataFeatureRoutes(deps));
  v1.route('/', scheduleRoutes(deps));
  v1.route('/', projectRoutes(deps));
  v1.route('/', statsRoutes(deps));
  v1.route('/', notifyRoutes(deps));
  v1.route('/', calendarSyncRoutes(deps));
  v1.route('/', eventTicketRoutes(deps));
  app.route('/v1', v1);

  // 6. static frontend (guarded — apps/web may not exist in this worktree)
  mountStaticFrontend(app, deps.webDistDir);

  return app;
}
