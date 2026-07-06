/**
 * Phase 5 route barrel (habits + focus) — keeps the app.ts edit to one
 * import + one line. Mounted behind auth + workspace gate like every other
 * workspace-scoped route group.
 */
import { Hono } from 'hono';
import { focusRoutes } from './focus';
import { habitRoutes } from './habits';
import type { AppDeps, AppEnv } from '../types';

export function phase5Routes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.route('/', habitRoutes(deps));
  app.route('/', focusRoutes(deps));
  return app;
}
