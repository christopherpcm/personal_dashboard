/**
 * iCal calendar subscriptions (plan.md §6.4): owner-scoped CRUD + the
 * hourly-fetch job's cross-workspace surface. Fetch errors are stored on the
 * row (`last_error`), never thrown to callers.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { CachedCalendarEvent } from '@flowtick/shared';
import type { Db } from '../client';
import { calendarSubscriptions } from '../schema';

export type CalendarSubscriptionRow = typeof calendarSubscriptions.$inferSelect;

export type CalendarSubsRepo = ReturnType<typeof calendarSubsRepo>;

/** Owner-scoped (personal entity): every query injects workspace AND user. */
export function calendarSubsRepo(db: Db, workspaceId: string, userId: string) {
  const own = () =>
    and(
      eq(calendarSubscriptions.workspaceId, workspaceId),
      eq(calendarSubscriptions.userId, userId),
    );

  return {
    async all(): Promise<CalendarSubscriptionRow[]> {
      return db
        .select()
        .from(calendarSubscriptions)
        .where(own())
        .orderBy(asc(calendarSubscriptions.icalUrl));
    },

    async byId(id: string): Promise<CalendarSubscriptionRow | null> {
      const rows = await db
        .select()
        .from(calendarSubscriptions)
        .where(and(eq(calendarSubscriptions.id, id), own()))
        .limit(1);
      return rows[0] ?? null;
    },

    async create(icalUrl: string): Promise<CalendarSubscriptionRow> {
      const rows = await db
        .insert(calendarSubscriptions)
        .values({ icalUrl, workspaceId, userId })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('calendar subscription insert returned no row');
      return row;
    },

    async delete(id: string): Promise<boolean> {
      const rows = await db
        .delete(calendarSubscriptions)
        .where(and(eq(calendarSubscriptions.id, id), own()))
        .returning({ id: calendarSubscriptions.id });
      return rows.length > 0;
    },
  };
}

/** Cross-workspace surface for the advisory-locked fetch job. */
export function calendarSubsJobRepo(db: Db) {
  return {
    async allSubscriptions(): Promise<CalendarSubscriptionRow[]> {
      return db.select().from(calendarSubscriptions);
    },

    /** Success: replace the cache and clear the error. */
    async saveFetchSuccess(id: string, events: CachedCalendarEvent[]): Promise<void> {
      await db
        .update(calendarSubscriptions)
        .set({ cachedEvents: events, lastFetchedAt: new Date(), lastError: null })
        .where(eq(calendarSubscriptions.id, id));
    },

    /** Failure: keep the previous cache, record the error on the row. */
    async saveFetchError(id: string, message: string): Promise<void> {
      await db
        .update(calendarSubscriptions)
        .set({ lastFetchedAt: new Date(), lastError: message.slice(0, 2000) })
        .where(eq(calendarSubscriptions.id, id));
    },
  };
}
