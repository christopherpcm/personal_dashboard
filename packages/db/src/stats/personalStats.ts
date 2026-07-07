/**
 * Personal KPI computation (plan.md §9 — Personal). Caller-scoped: every query
 * injects workspace_id AND restricts to tasks on the caller's plate.
 *
 * "My tasks" = tasks in one of MY lists (personal, owner-visible only) OR
 * project tasks assigned to me. This mirrors the visibility model in §4/§5 —
 * a Global Admin's stats never include other users' personal data.
 *
 * Formulas as implemented:
 * - completed        = tasks with status='done' AND completed_at in [from,to]
 * - completionRate   = completed / (completed + overdueOpen)   (plan §9 verbatim)
 * - onTimeRate       = completed-in-range with completed_at <= due_at
 *                        ÷ completed-in-range that HAVE a due_at
 * - overdueOpen      = non-terminal tasks with due_at < now (as of the call)
 * - aging buckets    = now - due_at: <=1d | 1-3d | 3-7d | 1-2w | 2w+
 * - habit adherence  = completed scheduled days ÷ expected scheduled days over
 *                      the window (timesPerWeek pro-rated as times×days/7,
 *                      capped at expected); habits created mid-window count
 *                      from their creation day
 * - achievementScore = round(100 × (0.35·completionRate + 0.20·onTimeRate
 *                        + 0.25·habitAdherence + 0.20·focusNorm)) where
 *                      focusNorm = min(1, avgDailyFocusSec / 3600) — one hour
 *                      of focus per day earns full marks on that component
 */
import { and, eq, gte, inArray, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import {
  computeStreaks,
  dayCounts,
  habitFrequencySchema,
  isScheduledOn,
  OVERDUE_AGING_BUCKETS,
  type HabitFrequency,
  type IsoDate,
  type OverdueAgingBucket,
  type PersonalFocusStats,
  type PersonalHabitStats,
  type PersonalStats,
  type PersonalTaskStats,
} from '@flowtick/shared';
import type { Db } from '../client';
import { focusRecords, habitLogs, habits, lists, tasks } from '../schema';
import { addDaysKey, enumerateDayKeys, localDayKey, startOfLocalDayUtc } from './dates';

const OPEN_STATUSES = ['open', 'in_progress', 'review'] as const;

export interface PersonalStatsOptions {
  from: Date;
  to: Date;
  /** minutes EAST of UTC — aligns day buckets to the client's midnight. */
  tzOffsetMinutes: number;
  /** injectable clock for tests. */
  now?: Date;
}

/** Result minus the rollup cache (the route attaches `cached`). */
export type PersonalStatsCore = Omit<PersonalStats, 'cached'>;

export async function computePersonalStats(
  db: Db,
  workspaceId: string,
  userId: string,
  opts: PersonalStatsOptions,
): Promise<PersonalStatsCore> {
  const now = opts.now ?? new Date();
  const { from, to, tzOffsetMinutes } = opts;

  // ------------------------------------------------------------------
  // "My plate" guard: my personal lists OR assigned to me (project tasks).
  // ------------------------------------------------------------------
  const mine = (): SQL =>
    and(
      eq(tasks.workspaceId, workspaceId),
      isNull(tasks.deletedAt),
      or(eq(lists.ownerUserId, userId), eq(tasks.assigneeId, userId)),
    ) as SQL;

  const selectMine = () =>
    db
      .select({
        id: tasks.id,
        status: tasks.status,
        dueAt: tasks.dueAt,
        completedAt: tasks.completedAt,
        createdAt: tasks.createdAt,
      })
      .from(tasks)
      .leftJoin(lists, eq(tasks.listId, lists.id));

  const windowMs = to.getTime() - from.getTime();
  const prevFrom = new Date(from.getTime() - windowMs);

  // Fetch the row sets we aggregate in JS (single pass each, bounded by range).
  const [completedRows, createdRows, overdueRows, prevCompletedRows] = await Promise.all([
    selectMine().where(
      and(
        mine(),
        eq(tasks.status, 'done'),
        gte(tasks.completedAt, from),
        lte(tasks.completedAt, to),
      ),
    ),
    selectMine().where(and(mine(), gte(tasks.createdAt, from), lte(tasks.createdAt, to))),
    selectMine().where(
      and(mine(), inArray(tasks.status, [...OPEN_STATUSES]), lt(tasks.dueAt, now)),
    ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(tasks)
      .leftJoin(lists, eq(tasks.listId, lists.id))
      .where(
        and(
          mine(),
          eq(tasks.status, 'done'),
          gte(tasks.completedAt, prevFrom),
          lt(tasks.completedAt, from),
        ),
      ),
  ]);

  // ------------------------------------------------------------------
  // Task stats
  // ------------------------------------------------------------------
  const completed = completedRows.length;
  const completedPrev = prevCompletedRows[0]?.count ?? 0;
  const created = createdRows.length;
  const overdueOpen = overdueRows.length;

  const withDue = completedRows.filter((r) => r.dueAt !== null);
  const onTime = withDue.filter(
    (r) => r.completedAt !== null && r.dueAt !== null && r.completedAt <= r.dueAt,
  ).length;

  const aging = agingBuckets(overdueRows.map((r) => r.dueAt as Date), now);

  const fromKey = localDayKey(from, tzOffsetMinutes);
  const toKey = localDayKey(to, tzOffsetMinutes);
  const perDayMap = new Map<string, { completed: number; created: number }>();
  for (const key of enumerateDayKeys(fromKey, toKey)) {
    perDayMap.set(key, { completed: 0, created: 0 });
  }
  for (const r of completedRows) {
    if (!r.completedAt) continue;
    const bucket = perDayMap.get(localDayKey(r.completedAt, tzOffsetMinutes));
    if (bucket) bucket.completed += 1;
  }
  for (const r of createdRows) {
    const bucket = perDayMap.get(localDayKey(r.createdAt, tzOffsetMinutes));
    if (bucket) bucket.created += 1;
  }

  const taskStats: PersonalTaskStats = {
    completed,
    completedPrev,
    created,
    completionRate: completed + overdueOpen > 0 ? completed / (completed + overdueOpen) : 0,
    onTimeRate: withDue.length > 0 ? onTime / withDue.length : 0,
    overdueOpen,
    aging,
    perDay: [...perDayMap.entries()].map(([date, v]) => ({ date, ...v })),
  };

  // ------------------------------------------------------------------
  // Focus stats (focus_records are user-private already)
  // ------------------------------------------------------------------
  const focus = await computeFocus(db, workspaceId, userId, from, to, prevFrom);

  // ------------------------------------------------------------------
  // Habit adherence + longest streak
  // ------------------------------------------------------------------
  const habitStats = await computeHabits(db, workspaceId, userId, fromKey, toKey, tzOffsetMinutes, now);

  // ------------------------------------------------------------------
  // Composite achievement score (weights documented in the module header)
  // ------------------------------------------------------------------
  const rangeDays = enumerateDayKeys(fromKey, toKey).length;
  const focusNorm = Math.min(1, focus.totalSec / rangeDays / 3600);
  const achievementScore = Math.round(
    100 *
      (0.35 * taskStats.completionRate +
        0.2 * taskStats.onTimeRate +
        0.25 * habitStats.adherence +
        0.2 * focusNorm),
  );

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    tasks: taskStats,
    focus,
    habits: habitStats,
    achievementScore,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function agingBuckets(
  dueDates: Date[],
  now: Date,
): { bucket: OverdueAgingBucket; count: number }[] {
  const DAY = 24 * 60 * 60 * 1000;
  const counts = new Map<OverdueAgingBucket, number>(
    OVERDUE_AGING_BUCKETS.map((b) => [b, 0]),
  );
  for (const due of dueDates) {
    const ageDays = (now.getTime() - due.getTime()) / DAY;
    const bucket: OverdueAgingBucket =
      ageDays <= 1 ? '<=1d' : ageDays <= 3 ? '1-3d' : ageDays <= 7 ? '3-7d' : ageDays <= 14 ? '1-2w' : '2w+';
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  return OVERDUE_AGING_BUCKETS.map((bucket) => ({ bucket, count: counts.get(bucket) ?? 0 }));
}

async function computeFocus(
  db: Db,
  workspaceId: string,
  userId: string,
  from: Date,
  to: Date,
  prevFrom: Date,
): Promise<PersonalFocusStats> {
  const own = and(eq(focusRecords.workspaceId, workspaceId), eq(focusRecords.userId, userId));
  const [totalsRows, prevRows] = await Promise.all([
    db
      .select({
        sessions: sql<number>`count(*)::int`,
        totalSec: sql<number>`coalesce(sum(${focusRecords.durationSec}), 0)::int`,
        pomoCount: sql<number>`count(*) filter (where ${focusRecords.type} = 'pomo')::int`,
        pomoCompletedCount: sql<number>`count(*) filter (where ${focusRecords.type} = 'pomo' and ${focusRecords.completed})::int`,
      })
      .from(focusRecords)
      .where(and(own, gte(focusRecords.startedAt, from), lte(focusRecords.startedAt, to))),
    db
      .select({ totalSec: sql<number>`coalesce(sum(${focusRecords.durationSec}), 0)::int` })
      .from(focusRecords)
      .where(and(own, gte(focusRecords.startedAt, prevFrom), lt(focusRecords.startedAt, from))),
  ]);
  const t = totalsRows[0] ?? { sessions: 0, totalSec: 0, pomoCount: 0, pomoCompletedCount: 0 };
  return {
    totalSec: t.totalSec,
    prevTotalSec: prevRows[0]?.totalSec ?? 0,
    sessions: t.sessions,
    avgSessionSec: t.sessions > 0 ? Math.round(t.totalSec / t.sessions) : 0,
    pomoCount: t.pomoCount,
    pomoCompletedCount: t.pomoCompletedCount,
    pomoCompletionRate: t.pomoCount > 0 ? t.pomoCompletedCount / t.pomoCount : 0,
  };
}

async function computeHabits(
  db: Db,
  workspaceId: string,
  userId: string,
  fromKey: IsoDate,
  toKey: IsoDate,
  tzOffsetMinutes: number,
  now: Date,
): Promise<PersonalHabitStats> {
  const habitRows = await db
    .select()
    .from(habits)
    .where(
      and(
        eq(habits.workspaceId, workspaceId),
        eq(habits.ownerUserId, userId),
        isNull(habits.archivedAt),
      ),
    );
  if (habitRows.length === 0) {
    return { activeHabits: 0, adherence: 0, longestStreak: 0, streakUnit: 'days' };
  }

  const logRows = await db
    .select({
      habitId: habitLogs.habitId,
      logDate: habitLogs.logDate,
      value: habitLogs.value,
    })
    .from(habitLogs)
    .where(
      and(
        eq(habitLogs.workspaceId, workspaceId),
        inArray(habitLogs.habitId, habitRows.map((h) => h.id)),
      ),
    );

  const logsByHabit = new Map<string, { logDate: string; value: number | null }[]>();
  for (const log of logRows) {
    const list = logsByHabit.get(log.habitId) ?? [];
    list.push(log);
    logsByHabit.set(log.habitId, list);
  }

  const todayKey = localDayKey(now, tzOffsetMinutes);
  const windowEnd = toKey < todayKey ? toKey : todayKey; // no future expected days
  let expectedTotal = 0;
  let doneTotal = 0;
  let longestStreak = 0;
  let streakUnit: 'days' | 'weeks' = 'days';

  for (const habit of habitRows) {
    const parsed = habitFrequencySchema.safeParse(habit.frequency);
    const frequency: HabitFrequency = parsed.success ? parsed.data : { type: 'daily' };
    const logs = logsByHabit.get(habit.id) ?? [];
    const completedDates = logs
      .filter((l) => dayCounts(l.value, habit.quantityGoal))
      .map((l) => l.logDate);

    // adherence window: habit creation day (local) .. min(to, today)
    const createdKey = localDayKey(habit.createdAt, tzOffsetMinutes);
    const start = createdKey > fromKey ? createdKey : fromKey;
    if (start <= windowEnd) {
      const days = enumerateDayKeys(start, windowEnd);
      if (frequency.type === 'timesPerWeek') {
        const expected = (frequency.times * days.length) / 7;
        const done = completedDates.filter((d) => d >= start && d <= windowEnd).length;
        expectedTotal += expected;
        doneTotal += Math.min(done, expected);
      } else {
        const scheduled = days.filter((d) => isScheduledOn(frequency, d));
        const completedSet = new Set(completedDates);
        expectedTotal += scheduled.length;
        doneTotal += scheduled.filter((d) => completedSet.has(d)).length;
      }
    }

    const streaks = computeStreaks(completedDates, frequency, todayKey);
    if (streaks.best > longestStreak) {
      longestStreak = streaks.best;
      streakUnit = streaks.unit;
    }
  }

  return {
    activeHabits: habitRows.length,
    adherence: expectedTotal > 0 ? Math.min(1, doneTotal / expectedTotal) : 0,
    longestStreak,
    streakUnit,
  };
}

/** Route default window: the trailing 30 LOCAL days (including today). */
export function defaultPersonalRange(
  now = new Date(),
  tzOffsetMinutes = 0,
): { from: Date; to: Date } {
  const toKey = localDayKey(now, tzOffsetMinutes);
  const fromKey = addDaysKey(toKey, -29);
  return { from: startOfLocalDayUtc(fromKey, tzOffsetMinutes), to: now };
}
