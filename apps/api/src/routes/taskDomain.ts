/**
 * Aggregator for the Phase-2 task domain so app.ts needs exactly one new
 * mount line (lists stay in ./lists.ts, mounted since Phase 1).
 */
import { Hono } from 'hono';
import { organizeRoutes } from './organize';
import { taskRoutes } from './tasks';
import type { AppDeps, AppEnv } from '../types';

export function taskDomainRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.route('/', taskRoutes(deps));
  app.route('/', organizeRoutes(deps));
  return app;
}
