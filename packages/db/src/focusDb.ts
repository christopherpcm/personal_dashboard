/**
 * User-scoped focus_records queries (plan.md §4/§5: focus records are
 * personal — `user_id = caller`). Same contract as scopedDb/habitsDb: every
 * statement injects `workspace_id = $ws` AND `user_id = $user`.
 *
 * Stats are aggregated in SQL (plan.md §9 style) with an optional client
 * timezone offset so "day" buckets align with the CLIENT's midnight.
 */
import { and, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import type { FocusBucket, FocusStats } from '@flowtick/shared';
import type { Db } from './client';
import { focusRecords, habits, lists, tasks } from './schema';

export type FocusRecordRow = typeof focusRecords.$inferSelect;

export type FocusDb = ReturnType<typeof focusDb>;

export function focusDb(db: Db, workspaceId: string, userId: string) {
  const own = () =>
    and(eq(focusRecords.workspaceId, workspaceId), eq(focusRecords.userId, userId));

  return {
    async create(values: {
      type: 'pomo' | 'stopwatch';
      startedAt: Date;
      durationSec: number;
      completed: boolean;
      taskId?: string | null;
      habitId?: string | null;
    }): Promise<FocusRecordRow> {
      const rows = await db
        .insert(focusRecords)
        .values({
          type: values.type,
          startedAt: values.startedAt,
          durationSec: values.durationSec,
          completed: values.completed,
          taskId: values.taskId ?? null,
          habitId: values.habitId ?? null,
          // scoping columns forced here — never taken from the caller
          workspaceId,
          userId,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('focus_record insert returned no row');
      return row;
    },

    async list(opts: { from?: Date; to?: Date; limit: number }): Promise<FocusRecordRow[]> {
      const conditions: SQL[] = [];
      const scope = own();
      if (scope) conditions.push(scope);
      if (opts.from) conditions.push(gte(focusRecords.startedAt, opts.from));
      if (opts.to) conditions.push(lte(focusRecords.startedAt, opts.to));
      return db
        .select()
        .from(focusRecords)
        .where(and(...conditions))
        .orderBy(desc(focusRecords.startedAt))
        .limit(opts.limit);
    },

    /**
     * Totals + per-bucket trend between [from, to]. `tzOffsetMinutes` shifts
     * timestamps before date_trunc so buckets match the client's local days.
     */
    async stats(opts: {
      from: Date;
      to: Date;
      bucket: FocusBucket;
      tzOffsetMinutes: number;
    }): Promise<FocusStats> {
      const range = and(
        own(),
        gte(focusRecords.startedAt, opts.from),
        lte(focusRecords.startedAt, opts.to),
      );

      const totalsRows = await db
        .select({
          sessions: sql<number>`count(*)::int`,
          totalSec: sql<number>`coalesce(sum(${focusRecords.durationSec}), 0)::int`,
          pomoCount: sql<number>`count(*) filter (where ${focusRecords.type} = 'pomo')::int`,
          pomoCompletedCount: sql<number>`count(*) filter (where ${focusRecords.type} = 'pomo' and ${focusRecords.completed})::int`,
        })
        .from(focusRecords)
        .where(range);
      const totals = totalsRows[0] ?? {
        sessions: 0,
        totalSec: 0,
        pomoCount: 0,
        pomoCompletedCount: 0,
      };

      // `at time zone 'UTC'` first: date_trunc on a raw timestamptz would use
      // the SESSION timezone (machine-dependent). This yields naive UTC wall
      // time, then the client offset shifts it to the client's local day.
      const shifted = sql`((${focusRecords.startedAt} at time zone 'UTC') + make_interval(mins => ${opts.tzOffsetMinutes}))`;
      const bucketExpr = sql<string>`to_char(date_trunc(${opts.bucket}, ${shifted}), 'YYYY-MM-DD')`;
      const trend = await db
        .select({
          bucketStart: bucketExpr,
          totalSec: sql<number>`coalesce(sum(${focusRecords.durationSec}), 0)::int`,
          sessions: sql<number>`count(*)::int`,
        })
        .from(focusRecords)
        .where(range)
        // ordinal 1 = bucketStart: the expression itself contains bind
        // params, which Postgres cannot match between SELECT and GROUP BY
        .groupBy(sql`1`)
        .orderBy(sql`1`);

      return {
        from: opts.from.toISOString(),
        to: opts.to.toISOString(),
        bucket: opts.bucket,
        totalSec: totals.totalSec,
        sessions: totals.sessions,
        avgSessionSec: totals.sessions > 0 ? Math.round(totals.totalSec / totals.sessions) : 0,
        pomoCount: totals.pomoCount,
        pomoCompletedCount: totals.pomoCompletedCount,
        pomoCompletionRate:
          totals.pomoCount > 0 ? totals.pomoCompletedCount / totals.pomoCount : 0,
        trend,
      };
    },

    /**
     * Wave 3: total focused time the caller has logged against one task.
     * focus_records are owner-private, so this is the caller's own time only
     * (plan.md §4/§5). Task visibility is checked by the route before calling.
     */
    async timeSpentOnTask(taskId: string): Promise<{ totalSec: number; sessions: number }> {
      const rows = await db
        .select({
          totalSec: sql<number>`coalesce(sum(${focusRecords.durationSec}), 0)::int`,
          sessions: sql<number>`count(*)::int`,
        })
        .from(focusRecords)
        .where(and(own(), eq(focusRecords.taskId, taskId)));
      const row = rows[0];
      return { totalSec: row?.totalSec ?? 0, sessions: row?.sessions ?? 0 };
    },

    /**
     * Link guard: may the caller attach a focus record to this task?
     * True only for tasks in THIS workspace that the caller can see as
     * "theirs": in one of their own lists, assigned to them, or created by
     * them. Read-only usage of the tasks tables.
     */
    async canLinkTask(taskId: string): Promise<boolean> {
      const rows = await db
        .select({ id: tasks.id })
        .from(tasks)
        .leftJoin(lists, eq(tasks.listId, lists.id))
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.workspaceId, workspaceId),
            sql`${tasks.deletedAt} is null`,
            sql`(${lists.ownerUserId} = ${userId} or ${tasks.assigneeId} = ${userId} or ${tasks.createdBy} = ${userId})`,
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    /** Link guard: the habit must be the caller's own. */
    async canLinkHabit(habitId: string): Promise<boolean> {
      const rows = await db
        .select({ id: habits.id })
        .from(habits)
        .where(
          and(
            eq(habits.id, habitId),
            eq(habits.workspaceId, workspaceId),
            eq(habits.ownerUserId, userId),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },
  };
}
