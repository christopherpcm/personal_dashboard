/**
 * iCal calendar subscriptions (plan.md §6.4 / §11):
 *   GET    /v1/calendar-subscriptions
 *   POST   /v1/calendar-subscriptions           (immediate first fetch; errors stored)
 *   DELETE /v1/calendar-subscriptions/:id
 *   GET    /v1/calendar-subscriptions/:id/events?from=&to=
 *
 * Owner-scoped personal entities; the hourly advisory-locked job refreshes
 * the cache (apps/api/src/jobs/notifyJobs.ts).
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import {
  createCalendarSubscriptionInput,
  type CachedCalendarEvent,
} from '@flowtick/shared';
import { calendarSubsRepo, type CalendarSubscriptionRow } from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import { fetchCalendarSubscription } from '../../jobs/notifyJobs';
import { assertFetchableUrl, BlockedUrlError } from '../../notify/safeFetch';
import { assertUuid } from '../projects/context';
import type { AppDeps, AppEnv } from '../../types';

function toDto(row: CalendarSubscriptionRow) {
  const events = (row.cachedEvents ?? []) as CachedCalendarEvent[];
  return {
    id: row.id,
    icalUrl: row.icalUrl,
    lastFetchedAt: row.lastFetchedAt ? row.lastFetchedAt.toISOString() : null,
    lastError: row.lastError,
    eventCount: events.length,
  };
}

export function calendarSubRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const repo = (c: Context<AppEnv>) =>
    calendarSubsRepo(deps.db, c.get('workspaceId'), c.get('user').id);

  // GET /v1/calendar-subscriptions
  app.get('/calendar-subscriptions', async (c) => {
    const rows = await repo(c).all();
    return c.json({ subscriptions: rows.map(toDto) });
  });

  // POST /v1/calendar-subscriptions
  app.post('/calendar-subscriptions', async (c) => {
    const input = await parseBody(c, createCalendarSubscriptionInput);
    // SECURITY (audit H-3): reject an unfetchable/internal destination BEFORE
    // inserting the row, so a blocked URL is a clear 400 rather than a stored
    // subscription the hourly cron would keep re-dialling. Address-level
    // checks still happen at connect time inside safeFetch.
    try {
      assertFetchableUrl(input.icalUrl);
    } catch (err) {
      if (err instanceof BlockedUrlError) {
        throw new ApiError(400, 'invalid_request', err.message);
      }
      throw err;
    }
    const r = repo(c);
    const created = await r.create(input.icalUrl);
    // Immediate first fetch — failures land in last_error, never thrown.
    await fetchCalendarSubscription(deps.db, created);
    const fresh = (await r.byId(created.id)) ?? created;
    return c.json({ subscription: toDto(fresh) }, 201);
  });

  // DELETE /v1/calendar-subscriptions/:id
  app.delete('/calendar-subscriptions/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'Calendar subscription');
    const removed = await repo(c).delete(id);
    if (!removed) throw new ApiError(404, 'not_found', 'Calendar subscription not found');
    return c.body(null, 204);
  });

  // GET /v1/calendar-subscriptions/:id/events?from=&to=
  app.get('/calendar-subscriptions/:id/events', async (c) => {
    const id = assertUuid(c.req.param('id'), 'Calendar subscription');
    const row = await repo(c).byId(id);
    if (!row) throw new ApiError(404, 'not_found', 'Calendar subscription not found');

    const parseBound = (name: string): Date | null => {
      const raw = c.req.query(name);
      if (!raw) return null;
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) {
        throw new ApiError(400, 'invalid_request', `${name} must be an ISO date/datetime`);
      }
      return d;
    };
    const from = parseBound('from');
    const to = parseBound('to');

    const events = ((row.cachedEvents ?? []) as CachedCalendarEvent[]).filter((ev) => {
      const start = new Date(ev.start).getTime();
      const end = ev.end ? new Date(ev.end).getTime() : start;
      if (from && end < from.getTime()) return false;
      if (to && start >= to.getTime()) return false;
      return true;
    });
    return c.json({ events, lastFetchedAt: row.lastFetchedAt, lastError: row.lastError });
  });

  return app;
}
