/**
 * Phase 4 route family (plan.md §7/§11), mounted behind the auth middleware
 * + workspace gate with ONE line in app.ts. Everything under here is
 * workspace-scoped and permission-checked via `can()`.
 */
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../../types';
import { boardRoutes } from './board';
import { collabRoutes } from './collab';
import { labelRoutes } from './labels';
import { projectCrudRoutes } from './projects';
import { sprintRoutes } from './sprints';

export function projectRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.route('/', projectCrudRoutes(deps));
  app.route('/', sprintRoutes(deps));
  app.route('/', labelRoutes(deps));
  app.route('/', boardRoutes(deps));
  app.route('/', collabRoutes(deps));
  return app;
}
