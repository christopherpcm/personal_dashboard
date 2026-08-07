/**
 * Project/Team KPI computation (plan.md §9 — Project/Team). Workspace-scoped;
 * the route gates on project visibility before calling in.
 *
 * Definitions as implemented:
 * - Burndown  — for the selected sprint (needs start+end dates): one point per
 *   sprint day; `remaining` = points/tasks of sprint tasks NOT done|wontdo as
 *   of that local day's end (status reconstructed from activity_log
 *   transitions); tasks created mid-sprint join `remaining` on their creation
 *   day (scope bumps are visible). `ideal` = linear from total scope on day 0
 *   to 0 on the last day. Days after "today" carry remaining=null.
 * - Velocity  — last 5 COMPLETED sprints: completedPoints = Σ estimate_points
 *   of tasks still in the sprint with status done; committedPoints = Σ points
 *   of all tasks currently in the sprint. (Unfinished tasks are moved out at
 *   completion, so a completed sprint's residue is its done work.)
 * - Cycle time — done tasks completed in [from,to]: hours from FIRST entry
 *   into in_progress (from activity transitions) to completed_at; tasks that
 *   never passed through in_progress are excluded. avg + median.
 * - Lead time  — done tasks completed in [from,to]: hours created_at →
 *   completed_at. avg + median.
 * - Throughput — done tasks per Monday-start week over [from,to].
 * - CFD        — status counts (wontdo folded into done) per local day over
 *   [from,to], sprint-scoped when a sprint is selected, else project-wide.
 * - WIP        — CURRENT tasks in in_progress|review per assignee.
 * - Scope      — sprint tasks created after sprint start (scope added), and
 *   tasks explicitly moved in from another sprint (carried over, from
 *   'task.sprint_changed'/'task.moved' activity meta).
 * - Overdue    — non-terminal project tasks with due_at < now.
 */
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  emptyStatusRecord,
  TASK_STATUSES,
  type AssigneeStatusRow,
  type BurndownPoint,
  type CfdPoint,
  type CreatorStatusRow,
  type DurationStat,
  type ProjectKpis,
  type ScopeStats,
  type TaskStatus,
  type ThroughputPoint,
  type VelocityPoint,
  type WipRow,
} from '@flowtick/shared';
import type { Db } from '../client';
import { activityLog, sprints, taskAssignees, tasks } from '../schema';
import {
  endOfLocalDayUtc,
  enumerateDayKeys,
  hoursBetween,
  localDayKey,
  mondayWeekKey,
} from './dates';
import { buildTimelines, firstEntered, statusAt, type StatusTransition, type TaskTimeline } from './timeline';

const WIP_STATUSES: readonly TaskStatus[] = ['in_progress', 'review'];

type SprintRowLite = {
  id: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  status: 'planned' | 'active' | 'completed';
};

export interface ProjectKpisOptions {
  from: Date;
  to: Date;
  tzOffsetMinutes: number;
  /** the selected sprint (route resolves ?sprint= or the active one). */
  sprint: SprintRowLite | null;
  now?: Date;
}

export type ProjectKpisCore = Omit<ProjectKpis, 'cached'>;

interface KpiTaskRow {
  id: string;
  status: TaskStatus;
  sprintId: string | null;
  assigneeId: string | null;
  /** Full assignee set (primary included) — drives per-assignee breakdowns. */
  assigneeIds: string[];
  createdBy: string;
  estimatePoints: number | null;
  dueAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}

export async function computeProjectKpis(
  db: Db,
  workspaceId: string,
  projectId: string,
  opts: ProjectKpisOptions,
): Promise<ProjectKpisCore> {
  const now = opts.now ?? new Date();
  const { from, to, tzOffsetMinutes, sprint } = opts;

  // ------------------------------------------------------------------
  // Load all (non-deleted) project tasks once; everything derives from it.
  // ------------------------------------------------------------------
  const taskRowsBase = await db
    .select({
      id: tasks.id,
      status: tasks.status,
      sprintId: tasks.sprintId,
      assigneeId: tasks.assigneeId,
      createdBy: tasks.createdBy,
      estimatePoints: tasks.estimatePoints,
      dueAt: tasks.dueAt,
      completedAt: tasks.completedAt,
      createdAt: tasks.createdAt,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.workspaceId, workspaceId),
        eq(tasks.projectId, projectId),
        isNull(tasks.deletedAt),
      ),
    );

  const taskIds = taskRowsBase.map((t) => t.id);
  const assigneeRows =
    taskIds.length === 0
      ? []
      : await db
          .select({ taskId: taskAssignees.taskId, userId: taskAssignees.userId })
          .from(taskAssignees)
          .where(inArray(taskAssignees.taskId, taskIds));
  const assigneeIdsByTask = new Map<string, string[]>();
  for (const row of assigneeRows) {
    const arr = assigneeIdsByTask.get(row.taskId) ?? [];
    arr.push(row.userId);
    assigneeIdsByTask.set(row.taskId, arr);
  }
  const taskRows: KpiTaskRow[] = taskRowsBase.map((t) => ({
    ...t,
    assigneeIds: assigneeIdsByTask.get(t.id) ?? [],
  }));

  // Status transitions + sprint moves from the activity log (one query).
  const activityRows = await db
    .select({
      entityId: activityLog.entityId,
      action: activityLog.action,
      meta: activityLog.meta,
      createdAt: activityLog.createdAt,
    })
    .from(activityLog)
    .where(
      and(
        eq(activityLog.workspaceId, workspaceId),
        eq(activityLog.entityType, 'task'),
        sql`${activityLog.meta}->>'projectId' = ${projectId}`,
        inArray(activityLog.action, ['task.moved', 'task.sprint_changed']),
      ),
    );

  const transitionsByTask = new Map<string, StatusTransition[]>();
  /** taskId -> saw a move INTO some sprint FROM another sprint. */
  const carriedInto = new Map<string, Set<string>>();
  for (const row of activityRows) {
    const meta = row.meta as Record<string, unknown>;
    if (row.action === 'task.moved') {
      const fromMeta = meta.from as { status?: string; sprintId?: string | null } | undefined;
      const toMeta = meta.to as { status?: string; sprintId?: string | null } | undefined;
      const fromStatus = fromMeta?.status as TaskStatus | undefined;
      const toStatus = toMeta?.status as TaskStatus | undefined;
      if (
        fromStatus &&
        toStatus &&
        fromStatus !== toStatus &&
        TASK_STATUSES.includes(fromStatus) &&
        TASK_STATUSES.includes(toStatus)
      ) {
        const list = transitionsByTask.get(row.entityId) ?? [];
        list.push({ at: row.createdAt, from: fromStatus, to: toStatus });
        transitionsByTask.set(row.entityId, list);
      }
      const fromSprint = fromMeta?.sprintId ?? null;
      const toSprint = toMeta?.sprintId ?? null;
      if (typeof toSprint === 'string' && typeof fromSprint === 'string' && fromSprint !== toSprint) {
        const set = carriedInto.get(row.entityId) ?? new Set<string>();
        set.add(toSprint);
        carriedInto.set(row.entityId, set);
      }
    } else if (row.action === 'task.sprint_changed') {
      const fromSprint = (meta.from as string | null | undefined) ?? null;
      const toSprint = (meta.to as string | null | undefined) ?? null;
      if (typeof toSprint === 'string' && typeof fromSprint === 'string' && fromSprint !== toSprint) {
        const set = carriedInto.get(row.entityId) ?? new Set<string>();
        set.add(toSprint);
        carriedInto.set(row.entityId, set);
      }
    }
  }

  const timelines = buildTimelines(taskRows, transitionsByTask);

  const sprintTasks = sprint ? taskRows.filter((t) => t.sprintId === sprint.id) : [];
  const scopedTasks = sprint ? sprintTasks : taskRows;

  const todayKey = localDayKey(now, tzOffsetMinutes);
  const fromKey = localDayKey(from, tzOffsetMinutes);
  const toKey = localDayKey(to, tzOffsetMinutes);

  // ------------------------------------------------------------------
  // Assemble every KPI
  // ------------------------------------------------------------------
  const doneInRange = taskRows.filter(
    (t) =>
      t.status === 'done' &&
      t.completedAt !== null &&
      t.completedAt >= from &&
      t.completedAt <= to,
  );

  return {
    projectId,
    from: from.toISOString(),
    to: to.toISOString(),
    sprint,
    burndown: sprint ? burndown(sprintTasks, timelines, sprint, todayKey, tzOffsetMinutes) : [],
    velocity: await velocity(db, workspaceId, projectId, taskRows),
    cycleTime: durations(
      doneInRange.map((t) => {
        const timeline = timelines.get(t.id);
        const started = timeline ? firstEntered(timeline, 'in_progress') : null;
        return started && t.completedAt ? hoursBetween(started, t.completedAt) : null;
      }),
    ),
    leadTime: durations(
      doneInRange.map((t) => (t.completedAt ? hoursBetween(t.createdAt, t.completedAt) : null)),
    ),
    throughput: throughput(doneInRange, fromKey, toKey, tzOffsetMinutes),
    cfd: cfd(scopedTasks, timelines, fromKey, toKey, todayKey, tzOffsetMinutes),
    wip: wip(taskRows),
    assigneeStatus: assigneeStatus(scopedTasks, from, to),
    creatorStatus: creatorStatus(scopedTasks),
    scope: scopeStats(sprintTasks, sprint, carriedInto),
    overdueCount: taskRows.filter(
      (t) => !isTerminal(t.status) && t.dueAt !== null && t.dueAt < now,
    ).length,
  };
}

// ---------------------------------------------------------------------------
// Individual KPI builders
// ---------------------------------------------------------------------------

function isTerminal(status: TaskStatus): boolean {
  return status === 'done' || status === 'wontdo';
}

function burndown(
  sprintTasks: KpiTaskRow[],
  timelines: Map<string, TaskTimeline>,
  sprint: SprintRowLite,
  todayKey: string,
  tzOffsetMinutes: number,
): BurndownPoint[] {
  if (!sprint.startDate || !sprint.endDate || sprint.startDate > sprint.endDate) return [];
  const days = enumerateDayKeys(sprint.startDate, sprint.endDate);
  const n = Math.max(1, days.length - 1);
  const totalPoints = sum(sprintTasks.map((t) => t.estimatePoints ?? 0));
  const totalTasks = sprintTasks.length;

  return days.map((date, i) => {
    const ideal = 1 - i / n;
    if (date > todayKey) {
      return {
        date,
        idealPoints: round2(totalPoints * ideal),
        idealTasks: round2(totalTasks * ideal),
        remainingPoints: null,
        remainingTasks: null,
      };
    }
    const cutoff = endOfLocalDayUtc(date, tzOffsetMinutes);
    let remainingPoints = 0;
    let remainingTasks = 0;
    for (const task of sprintTasks) {
      const timeline = timelines.get(task.id);
      if (!timeline) continue;
      const status = statusAt(timeline, cutoff);
      if (status === null || isTerminal(status)) continue; // not created yet | finished
      remainingPoints += task.estimatePoints ?? 0;
      remainingTasks += 1;
    }
    return {
      date,
      idealPoints: round2(totalPoints * ideal),
      idealTasks: round2(totalTasks * ideal),
      remainingPoints: round2(remainingPoints),
      remainingTasks,
    };
  });
}

async function velocity(
  db: Db,
  workspaceId: string,
  projectId: string,
  taskRows: KpiTaskRow[],
): Promise<VelocityPoint[]> {
  const completedSprints = await db
    .select({
      id: sprints.id,
      name: sprints.name,
      startDate: sprints.startDate,
      createdAt: sprints.createdAt,
    })
    .from(sprints)
    .where(
      and(
        eq(sprints.workspaceId, workspaceId),
        eq(sprints.projectId, projectId),
        eq(sprints.status, 'completed'),
      ),
    )
    .orderBy(desc(sql`coalesce(${sprints.startDate}::text, '')`), desc(sprints.createdAt))
    .limit(5);

  const bySprint = new Map<string, KpiTaskRow[]>();
  for (const task of taskRows) {
    if (!task.sprintId) continue;
    const list = bySprint.get(task.sprintId) ?? [];
    list.push(task);
    bySprint.set(task.sprintId, list);
  }

  // oldest -> newest for the chart
  return completedSprints.reverse().map((s) => {
    const inSprint = bySprint.get(s.id) ?? [];
    return {
      sprintId: s.id,
      sprintName: s.name,
      committedPoints: round2(sum(inSprint.map((t) => t.estimatePoints ?? 0))),
      completedPoints: round2(
        sum(inSprint.filter((t) => t.status === 'done').map((t) => t.estimatePoints ?? 0)),
      ),
    };
  });
}

function durations(hoursList: (number | null)[]): DurationStat {
  // Transition instants come from the DB clock (activity created_at) while
  // completed_at comes from the app clock; allow ~72s of skew (clamped to 0)
  // so a same-instant open->in_progress->done does not vanish from the stat.
  const values = hoursList
    .filter((h): h is number => h !== null && h >= -0.02)
    .map((h) => Math.max(0, h))
    .sort((a, b) => a - b);
  if (values.length === 0) return { avgHours: 0, medianHours: 0, count: 0 };
  const avg = sum(values) / values.length;
  const mid = Math.floor(values.length / 2);
  const median =
    values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
  return { avgHours: round2(avg), medianHours: round2(median), count: values.length };
}

function throughput(
  doneInRange: KpiTaskRow[],
  fromKey: string,
  toKey: string,
  tzOffsetMinutes: number,
): ThroughputPoint[] {
  const counts = new Map<string, number>();
  // pre-seed every week in range so flat weeks render as 0
  for (const day of enumerateDayKeys(fromKey, toKey)) {
    counts.set(mondayWeekKey(day), 0);
  }
  for (const t of doneInRange) {
    if (!t.completedAt) continue;
    const week = mondayWeekKey(localDayKey(t.completedAt, tzOffsetMinutes));
    counts.set(week, (counts.get(week) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([weekStart, count]) => ({ weekStart, count }));
}

function cfd(
  scopedTasks: KpiTaskRow[],
  timelines: Map<string, TaskTimeline>,
  fromKey: string,
  toKey: string,
  todayKey: string,
  tzOffsetMinutes: number,
): CfdPoint[] {
  const lastKey = toKey < todayKey ? toKey : todayKey;
  if (fromKey > lastKey) return [];
  return enumerateDayKeys(fromKey, lastKey).map((date) => {
    const cutoff = endOfLocalDayUtc(date, tzOffsetMinutes);
    const point: CfdPoint = { date, open: 0, in_progress: 0, review: 0, done: 0 };
    for (const task of scopedTasks) {
      const timeline = timelines.get(task.id);
      if (!timeline) continue;
      const status = statusAt(timeline, cutoff);
      if (status === null) continue;
      if (status === 'done' || status === 'wontdo') point.done += 1;
      else point[status] += 1;
    }
    return point;
  });
}

/** Each row's assignee ids, or `[null]` (the "unassigned" bucket) when empty. */
function assigneeBuckets(t: { assigneeIds: string[] }): (string | null)[] {
  return t.assigneeIds.length > 0 ? t.assigneeIds : [null];
}

/** A task with N assignees contributes to N rows — see workload() for the rationale. */
function wip(taskRows: KpiTaskRow[]): WipRow[] {
  const counts = new Map<string | null, number>();
  for (const t of taskRows) {
    if (!WIP_STATUSES.includes(t.status)) continue;
    for (const assigneeId of assigneeBuckets(t)) {
      counts.set(assigneeId, (counts.get(assigneeId) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([assigneeId, count]) => ({ assigneeId, count }))
    .sort((a, b) => b.count - a.count);
}

function assigneeStatus(scopedTasks: KpiTaskRow[], from: Date, to: Date): AssigneeStatusRow[] {
  const rows = new Map<string | null, AssigneeStatusRow>();
  for (const t of scopedTasks) {
    for (const assigneeId of assigneeBuckets(t)) {
      let row = rows.get(assigneeId);
      if (!row) {
        row = { assigneeId, byStatus: emptyStatusRecord(), total: 0, completedInRange: 0 };
        rows.set(assigneeId, row);
      }
      row.byStatus[t.status] += 1;
      row.total += 1;
      if (t.status === 'done' && t.completedAt && t.completedAt >= from && t.completedAt <= to) {
        row.completedInRange += 1;
      }
    }
  }
  return [...rows.values()].sort((a, b) => b.total - a.total);
}

function creatorStatus(scopedTasks: KpiTaskRow[]): CreatorStatusRow[] {
  const rows = new Map<string, CreatorStatusRow>();
  for (const t of scopedTasks) {
    let row = rows.get(t.createdBy);
    if (!row) {
      row = { userId: t.createdBy, byStatus: emptyStatusRecord(), total: 0 };
      rows.set(t.createdBy, row);
    }
    row.byStatus[t.status] += 1;
    row.total += 1;
  }
  return [...rows.values()].sort((a, b) => b.total - a.total);
}

function scopeStats(
  sprintTasks: KpiTaskRow[],
  sprint: SprintRowLite | null,
  carriedInto: Map<string, Set<string>>,
): ScopeStats {
  if (!sprint) {
    return { totalTasks: 0, totalPoints: 0, scopeAddedCount: 0, scopeAddedPoints: 0, carriedInCount: 0 };
  }
  const startInstant = sprint.startDate ? new Date(`${sprint.startDate}T00:00:00.000Z`) : null;
  const added = startInstant
    ? sprintTasks.filter((t) => t.createdAt > startInstant)
    : [];
  const carried = sprintTasks.filter((t) => carriedInto.get(t.id)?.has(sprint.id)).length;
  return {
    totalTasks: sprintTasks.length,
    totalPoints: round2(sum(sprintTasks.map((t) => t.estimatePoints ?? 0))),
    scopeAddedCount: added.length,
    scopeAddedPoints: round2(sum(added.map((t) => t.estimatePoints ?? 0))),
    carriedInCount: carried,
  };
}

// ---------------------------------------------------------------------------

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Overdue count for the whole project as of now (reused by rollups). */
export async function projectOverdueCount(
  db: Db,
  workspaceId: string,
  projectId: string,
  now = new Date(),
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(tasks)
    .where(
      and(
        eq(tasks.workspaceId, workspaceId),
        eq(tasks.projectId, projectId),
        isNull(tasks.deletedAt),
        inArray(tasks.status, ['open', 'in_progress', 'review']),
        lt(tasks.dueAt, now),
      ),
    );
  return rows[0]?.count ?? 0;
}
