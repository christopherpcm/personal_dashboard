/**
 * Phase 7 route family, mounted with ONE line in apps/api/src/app.ts:
 * notifications, reminders, Web Push, search, export/import, iCal subs.
 * All behind the auth + workspace gate like every other /v1 route.
 */
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../../types';
import { calendarSubRoutes } from './calendarSubs';
import { exportImportRoutes } from './exportImport';
import { notificationRoutes } from './notifications';
import { pushRoutes } from './push';
import { reminderRoutes } from './reminders';
import { searchRoutes } from './search';

export function notifyRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.route('/', notificationRoutes(deps));
  app.route('/', reminderRoutes(deps));
  app.route('/', pushRoutes(deps));
  app.route('/', searchRoutes(deps));
  app.route('/', exportImportRoutes(deps));
  app.route('/', calendarSubRoutes(deps));
  return app;
}
