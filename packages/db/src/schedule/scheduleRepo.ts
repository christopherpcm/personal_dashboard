/**
 * Auto-scheduling repository (Wave 3): the DB side of the scheduler.
 *
 * - gathers candidate tasks + busy blocks under the caller's visibility scope,
 * - runs the pure engine (./engine.ts) to compute a proposal,
 * - applies placements (honoring the due-date-preservation rule),
 * - clears every auto-scheduled placement (the escape hatch).
 *
 * Visibility mirrors taskRepo: personal-list tasks are owner-only; project
 * tasks are member-only AND must be assigned to the caller to be a candidate.
 */
import { and, eq, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import { hhmmToMinutes } from '@flowtick/shared';
import type { AutoSchedulePrefs, CachedCalendarEvent, UpdateMePrefsInput } from '@flowtick/shared';
import type { Db } from '../client';
import { calendarAccounts, calendarSubscriptions, tasks, users } from '../schema';
import { OPEN_STATUSES, inOwnListCond, inVisibleProjectCond, type TaskScope } from '../tasks/visibility';
import {
  planSchedule,
  type BusyInterval,
  type EngineResult,
  type PlannerPrefs,
  type PlannerTask,
} from './engine';

type TaskRow = typeof tasks.$inferSelect;

const MINUTE_MS = 60_000;

export interface SchedulePlanOptions {
  now: Date;
  horizonDays: number;
  tz: string;
}

export interface SchedulePlanResult extends EngineResult {
  /** Candidate rows keyed by id — the apply step only touches these. */
  candidatesById: Map<string, TaskRow>;
}

/** Read + normalize the caller's auto-schedule prefs from users.prefs. */
export async function readUserPrefs(db: Db, userId: string): Promise<unknown> {
  const rows = await db.select({ prefs: users.prefs }).from(users).where(eq(users.id, userId)).limit(1);
  return rows[0]?.prefs ?? {};
}

/**
 * Shallow top-level merge into users.prefs (e.g. `{ autoSchedule: {…} }`), so
 * unrelated keys (digestHour, …) are preserved. Returns the merged prefs blob.
 */
export async function mergeUserPrefs(
  db: Db,
  userId: string,
  patch: UpdateMePrefsInput,
): Promise<Record<string, unknown>> {
  const current = await readUserPrefs(db, userId);
  const base = current && typeof current === 'object' ? (current as Record<string, unknown>) : {};
  const merged = { ...base, ...patch };
  await db.update(users).set({ prefs: merged, updatedAt: new Date() }).where(eq(users.id, userId));
  return merged;
}

/** Persist the user's IANA timezone (users.timezone column). */
export async function setUserTimezone(db: Db, userId: string, timezone: string): Promise<void> {
  await db.update(users).set({ timezone, updatedAt: new Date() }).where(eq(users.id, userId));
}

/** Read a user's stored IANA timezone (null when never set). */
export async function getUserTimezone(db: Db, userId: string): Promise<string | null> {
  const rows = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, userId)).limit(1);
  return rows[0]?.tz ?? null;
}

function busyFromTimedTask(row: TaskRow, minBlockMinutes: number): BusyInterval | null {
  if (row.isAllDay) return null;
  const start = row.startAt?.getTime() ?? row.dueAt?.getTime() ?? null;
  if (start === null) return null;
  let end: number;
  if (row.startAt && row.dueAt && row.dueAt.getTime() > row.startAt.getTime()) {
    end = row.dueAt.getTime();
  } else {
    end = start + (row.durationMinutes ?? minBlockMinutes) * MINUTE_MS;
  }
  return end > start ? { start, end } : null;
}

/** Tolerantly read one connected-calendar busy entry (shape may vary by sibling). */
function busyFromCachedEntry(entry: unknown, minBlockMinutes: number): BusyInterval | null {
  if (!entry || typeof entry !== 'object') return null;
  const e = entry as Record<string, unknown>;
  if (e.allDay === true) return null;
  const startRaw = (e.start ?? e.startAt ?? e.start_time) as unknown;
  const endRaw = (e.end ?? e.endAt ?? e.end_time) as unknown;
  if (typeof startRaw !== 'string') return null;
  const start = new Date(startRaw).getTime();
  if (Number.isNaN(start)) return null;
  let end = typeof endRaw === 'string' ? new Date(endRaw).getTime() : NaN;
  if (Number.isNaN(end)) end = start + minBlockMinutes * MINUTE_MS;
  return end > start ? { start, end } : null;
}

export function scheduleRepo(db: Db, scope: TaskScope) {
  /** Candidate condition: sizeable, un-fixed tasks the caller can act on. */
  function candidateCond(): SQL {
    const home = or(
      inOwnListCond(db, scope),
      and(inVisibleProjectCond(db, scope), eq(tasks.assigneeId, scope.userId)),
    );
    return and(
      eq(tasks.workspaceId, scope.workspaceId),
      isNull(tasks.deletedAt),
      isNull(tasks.recurrenceRrule),
      inArray(tasks.status, [...OPEN_STATUSES]),
      // open + no start_at, OR previously auto-scheduled (re-flowable).
      or(isNull(tasks.startAt), eq(tasks.autoScheduled, true)),
      home,
    ) as SQL;
  }

  /** Every caller-visible non-deleted task (for busy computation). */
  function visibleCond(): SQL {
    return and(
      eq(tasks.workspaceId, scope.workspaceId),
      isNull(tasks.deletedAt),
      or(inOwnListCond(db, scope), inVisibleProjectCond(db, scope)),
    ) as SQL;
  }

  async function gatherCandidates(): Promise<TaskRow[]> {
    return db.select().from(tasks).where(candidateCond());
  }

  async function gatherBusy(
    excludeIds: Set<string>,
    minBlockMinutes: number,
    windowStart: number,
    windowEnd: number,
  ): Promise<BusyInterval[]> {
    const out: BusyInterval[] = [];
    const clip = (iv: BusyInterval | null): void => {
      if (!iv) return;
      const start = Math.max(iv.start, windowStart);
      const end = Math.min(iv.end, windowEnd);
      if (end > start) out.push({ start, end });
    };

    // 1. Existing timed tasks (any caller-visible task that isn't a candidate).
    const timed = await db
      .select()
      .from(tasks)
      .where(and(visibleCond(), or(isNotNull(tasks.startAt), isNotNull(tasks.dueAt))) as SQL);
    for (const row of timed) {
      if (excludeIds.has(row.id)) continue;
      clip(busyFromTimedTask(row, minBlockMinutes));
    }

    // 2. iCal subscription cached events (owner-scoped).
    const subs = await db
      .select({ cachedEvents: calendarSubscriptions.cachedEvents })
      .from(calendarSubscriptions)
      .where(
        and(
          eq(calendarSubscriptions.workspaceId, scope.workspaceId),
          eq(calendarSubscriptions.userId, scope.userId),
        ),
      );
    for (const sub of subs) {
      const events = (sub.cachedEvents ?? []) as CachedCalendarEvent[];
      for (const ev of events) {
        if (ev.allDay) continue;
        const start = new Date(ev.start).getTime();
        if (Number.isNaN(start)) continue;
        const end = ev.end ? new Date(ev.end).getTime() : start + minBlockMinutes * MINUTE_MS;
        clip(end > start ? { start, end } : null);
      }
    }

    // 3. Connected-calendar busy (calendar_accounts.cached_busy) — defensive:
    //    the table exists on this branch but may have no rows; the entry shape
    //    is owned by the calendar-sync sibling, so parse tolerantly.
    const accounts = await db
      .select({ cachedBusy: calendarAccounts.cachedBusy })
      .from(calendarAccounts)
      .where(
        and(
          eq(calendarAccounts.workspaceId, scope.workspaceId),
          eq(calendarAccounts.userId, scope.userId),
        ),
      );
    for (const acct of accounts) {
      const entries = Array.isArray(acct.cachedBusy) ? acct.cachedBusy : [];
      for (const entry of entries) clip(busyFromCachedEntry(entry, minBlockMinutes));
    }

    return out;
  }

  async function plan(prefs: AutoSchedulePrefs, opts: SchedulePlanOptions): Promise<SchedulePlanResult> {
    const candidates = await gatherCandidates();
    const candidatesById = new Map(candidates.map((c) => [c.id, c]));

    const windowStart = opts.now.getTime();
    const windowEnd = windowStart + opts.horizonDays * 24 * 60 * MINUTE_MS;
    const busy = await gatherBusy(
      new Set(candidatesById.keys()),
      prefs.minBlockMinutes,
      windowStart,
      windowEnd,
    );

    const plannerTasks: PlannerTask[] = candidates.map((c) => ({
      id: c.id,
      title: c.title,
      durationMinutes: c.durationMinutes,
      dueAt: c.dueAt,
      priority: c.priority,
      createdAt: c.createdAt,
    }));

    const plannerPrefs: PlannerPrefs = {
      workdayStartMinutes: hhmmToMinutes(prefs.workdayStart),
      workdayEndMinutes: hhmmToMinutes(prefs.workdayEnd),
      workingDays: new Set(prefs.workingDays),
      minBlockMinutes: prefs.minBlockMinutes,
    };

    const result = planSchedule(plannerTasks, busy, plannerPrefs, {
      now: opts.now,
      horizonDays: opts.horizonDays,
      tz: opts.tz,
    });
    return { ...result, candidatesById };
  }

  /**
   * Write placements. Due-date-preservation rule:
   *  - task already has dueAt → set start_at only (keep the deadline);
   *  - task has no dueAt → set start_at AND dueAt = start + duration.
   * Both set auto_scheduled = true. Only candidate rows are touched.
   */
  async function apply(
    placements: readonly { taskId: string; start: Date; end: Date }[],
    candidatesById: Map<string, TaskRow>,
  ): Promise<string[]> {
    const now = new Date();
    const applied: string[] = [];
    for (const p of placements) {
      const row = candidatesById.get(p.taskId);
      if (!row) continue; // never touch a non-candidate
      const set: Partial<TaskRow> = { startAt: p.start, autoScheduled: true, updatedAt: now };
      if (row.dueAt === null) set.dueAt = p.end;
      const updated = await db
        .update(tasks)
        .set(set)
        .where(and(eq(tasks.id, p.taskId), eq(tasks.workspaceId, scope.workspaceId)))
        .returning({ id: tasks.id });
      if (updated[0]) applied.push(updated[0].id);
    }
    return applied;
  }

  /**
   * Escape hatch: un-schedule every auto-scheduled task the caller can see.
   * Clears start_at and the auto_scheduled flag; per the spec it restores
   * nothing else (a due date we assigned to a formerly-undated task remains).
   */
  async function clear(): Promise<string[]> {
    const rows = await db
      .update(tasks)
      .set({ startAt: null, autoScheduled: false, updatedAt: new Date() })
      .where(
        and(
          eq(tasks.workspaceId, scope.workspaceId),
          eq(tasks.autoScheduled, true),
          or(inOwnListCond(db, scope), inVisibleProjectCond(db, scope)),
        ) as SQL,
      )
      .returning({ id: tasks.id });
    return rows.map((r) => r.id);
  }

  return { plan, apply, clear, gatherCandidates };
}
