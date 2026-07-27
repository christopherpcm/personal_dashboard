/**
 * Connected external calendars (Google / Microsoft) — Wave 3, two-way sync.
 *
 * Mirrors the iCal subscription pattern (notify/calendarSubsRepo.ts):
 *   - `calendarAccountsRepo(db, ws, user)` — owner-scoped CRUD (every query
 *     injects workspace AND user; other users' rows are invisible).
 *   - `calendarAccountsJobRepo(db)` — cross-workspace surface for the
 *     advisory-locked 15-min sync cron and manual sync runs. Sync errors are
 *     stored on the row (`last_error`), never thrown to callers.
 *
 * Tokens live only in this table and are never returned by the route layer.
 */
import { and, asc, eq, gte, isNull, lte, ne, or } from 'drizzle-orm';
import type { CachedBusy, CalendarProvider } from '@flowtick/shared';
import type { Db } from '../client';
import { calendarAccounts, tasks } from '../schema';
import { decryptToken, encryptToken } from './tokenCrypto';

export type CalendarAccountRow = typeof calendarAccounts.$inferSelect;

/**
 * Decrypt the token columns on the way OUT of the database (audit M-5).
 * Every read path funnels through here, so callers keep seeing plaintext and
 * no sync/refresh code had to change. Legacy plaintext rows pass through
 * untouched — see tokenCrypto.ts.
 */
function decryptRow(row: CalendarAccountRow): CalendarAccountRow {
  return {
    ...row,
    accessToken: decryptToken(row.accessToken),
    refreshToken: decryptToken(row.refreshToken),
  };
}

export type CalendarAccountsRepo = ReturnType<typeof calendarAccountsRepo>;

export interface NewCalendarAccount {
  provider: CalendarProvider;
  accountEmail: string;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: Date | null;
  targetCalendarId: string | null;
  cachedBusy: CachedBusy;
}

/** Owner-scoped (personal entity): every query injects workspace AND user. */
export function calendarAccountsRepo(db: Db, workspaceId: string, userId: string) {
  const own = () =>
    and(eq(calendarAccounts.workspaceId, workspaceId), eq(calendarAccounts.userId, userId));

  return {
    async all(): Promise<CalendarAccountRow[]> {
      const rows = await db
        .select()
        .from(calendarAccounts)
        .where(own())
        .orderBy(asc(calendarAccounts.createdAt));
      return rows.map(decryptRow);
    },

    async byId(id: string): Promise<CalendarAccountRow | null> {
      const rows = await db
        .select()
        .from(calendarAccounts)
        .where(and(eq(calendarAccounts.id, id), own()))
        .limit(1);
      return rows[0] ? decryptRow(rows[0]) : null;
    },

    async create(values: NewCalendarAccount): Promise<CalendarAccountRow> {
      const rows = await db
        .insert(calendarAccounts)
        .values({
          ...values,
          // sealed on the way IN — plaintext never reaches a row, a backup, or
          // a replication stream
          accessToken: encryptToken(values.accessToken),
          refreshToken: encryptToken(values.refreshToken),
          workspaceId,
          userId,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('calendar account insert returned no row');
      return decryptRow(row);
    },

    async delete(id: string): Promise<boolean> {
      const rows = await db
        .delete(calendarAccounts)
        .where(and(eq(calendarAccounts.id, id), own()))
        .returning({ id: calendarAccounts.id });
      return rows.length > 0;
    },

    /** Only one account per provider per user — call before create() on (re)connect. */
    async deleteByProvider(provider: CalendarProvider): Promise<void> {
      await db
        .delete(calendarAccounts)
        .where(and(own(), eq(calendarAccounts.provider, provider)));
    },
  };
}

/** One timed FlowTick task the push side upserts as a provider event. */
export interface PushableTask {
  id: string;
  title: string;
  dueAt: Date;
  isAllDay: boolean;
  durationMinutes: number | null;
}

/** Cross-workspace surface for the advisory-locked sync job + manual runs. */
export function calendarAccountsJobRepo(db: Db) {
  return {
    async allAccounts(): Promise<CalendarAccountRow[]> {
      const rows = await db.select().from(calendarAccounts);
      return rows.map(decryptRow);
    },

    async byId(id: string): Promise<CalendarAccountRow | null> {
      const rows = await db
        .select()
        .from(calendarAccounts)
        .where(eq(calendarAccounts.id, id))
        .limit(1);
      return rows[0] ? decryptRow(rows[0]) : null;
    },

    /** Persist refreshed OAuth tokens (transparent refresh path). */
    async saveTokens(
      id: string,
      values: { accessToken: string; refreshToken?: string | null; tokenExpiresAt: Date | null },
    ): Promise<void> {
      await db
        .update(calendarAccounts)
        .set({
          accessToken: encryptToken(values.accessToken),
          ...(values.refreshToken !== undefined
            ? { refreshToken: encryptToken(values.refreshToken) }
            : {}),
          tokenExpiresAt: values.tokenExpiresAt,
        })
        .where(eq(calendarAccounts.id, id));
    },

    /** Success: replace busy+mapping cache, advance cursor, clear the error. */
    async saveSyncSuccess(
      id: string,
      values: { cachedBusy: CachedBusy; syncCursor: string | null },
    ): Promise<void> {
      await db
        .update(calendarAccounts)
        .set({
          cachedBusy: values.cachedBusy,
          syncCursor: values.syncCursor,
          lastSyncedAt: new Date(),
          lastError: null,
        })
        .where(eq(calendarAccounts.id, id));
    },

    /**
     * Write cached_busy only (no cursor/error/time change). Used to checkpoint
     * the push mapping when a sync fails mid-way, so the next run won't create
     * duplicate provider events.
     */
    async saveCachedBusy(id: string, cachedBusy: CachedBusy): Promise<void> {
      await db
        .update(calendarAccounts)
        .set({ cachedBusy })
        .where(eq(calendarAccounts.id, id));
    },

    /** Failure: keep the previous cache/cursor, record the error on the row. */
    async saveSyncError(id: string, message: string): Promise<void> {
      await db
        .update(calendarAccounts)
        .set({ lastSyncedAt: new Date(), lastError: message.slice(0, 2000) })
        .where(eq(calendarAccounts.id, id));
    },

    /**
     * The user's timed, live tasks in [from, to] to mirror onto the provider
     * calendar: due date set, not done/wontdo, not trashed, and owned by the
     * user (created by them OR assigned to them).
     */
    async timedTasksForUser(
      workspaceId: string,
      userId: string,
      from: Date,
      to: Date,
    ): Promise<PushableTask[]> {
      const rows = await db
        .select({
          id: tasks.id,
          title: tasks.title,
          dueAt: tasks.dueAt,
          isAllDay: tasks.isAllDay,
          durationMinutes: tasks.durationMinutes,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.workspaceId, workspaceId),
            isNull(tasks.deletedAt),
            ne(tasks.status, 'done'),
            ne(tasks.status, 'wontdo'),
            gte(tasks.dueAt, from),
            lte(tasks.dueAt, to),
            or(eq(tasks.createdBy, userId), eq(tasks.assigneeId, userId)),
          ),
        );
      return rows
        .filter((r): r is PushableTask => r.dueAt !== null)
        .map((r) => ({
          id: r.id,
          title: r.title,
          dueAt: r.dueAt,
          isAllDay: r.isAllDay,
          durationMinutes: r.durationMinutes,
        }));
    },
  };
}
