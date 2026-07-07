/**
 * Phase 6 (KPIs, metrics & dashboards — plan.md §9) shared surface:
 * Zod query schemas for the /v1/stats + /v1/projects/:id/kpis routes and the
 * wire types the dashboards consume.
 *
 * Kept in ONE file (exported from index.ts with a single line) so sibling
 * waves editing schemas.ts never conflict with this one.
 */
import { z } from 'zod';
import { TASK_STATUSES, type TaskStatus } from './schemas';

// ---------------------------------------------------------------------------
// Query schemas
// ---------------------------------------------------------------------------

/** Any datetime `Date.parse` accepts (stored/compared as timestamptz). */
const isoDateTime = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid datetime');

/** minutes EAST of UTC (IST = +330) so day/week buckets align to the client. */
const tzOffset = z.coerce
  .number()
  .int()
  .min(-14 * 60)
  .max(14 * 60)
  .default(0);

/** GET /v1/stats/personal?from&to&tzOffsetMinutes — trailing 30d by default. */
export const personalStatsQuery = z.object({
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  tzOffsetMinutes: tzOffset,
});
export type PersonalStatsQuery = z.infer<typeof personalStatsQuery>;

/** GET /v1/projects/:id/kpis?from&to&sprint&tzOffsetMinutes */
export const projectKpisQuery = z.object({
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  sprint: z.uuid().optional(),
  tzOffsetMinutes: tzOffset,
});
export type ProjectKpisQuery = z.infer<typeof projectKpisQuery>;

// ---------------------------------------------------------------------------
// Rollup cache (stats_rollups) wire shape
// ---------------------------------------------------------------------------

/** Cached scalar KPIs read back from stats_rollups (plan.md §9 cache layer). */
export interface RollupCache {
  /** ISO timestamp of the most recent rollup for this scope, or null if never. */
  computedAt: string | null;
  /** metric name -> value (see STATS_ROLLUP_METRICS). */
  metrics: Record<string, number>;
}

export const PERSONAL_ROLLUP_METRICS = [
  'tasks_completed',
  'completion_rate',
  'on_time_rate',
  'overdue_open',
  'focus_sec',
  'habit_adherence',
  'achievement_score',
] as const;

export const PROJECT_ROLLUP_METRICS = [
  'velocity_avg_points',
  'cycle_time_avg_hours',
  'lead_time_avg_hours',
  'throughput_week_avg',
  'overdue_count',
  'wip_total',
] as const;

// ---------------------------------------------------------------------------
// Personal KPI wire types (plan.md §9 — Personal)
// ---------------------------------------------------------------------------

/** Fixed overdue-aging buckets (older = later in the array). */
export const OVERDUE_AGING_BUCKETS = ['<=1d', '1-3d', '3-7d', '1-2w', '2w+'] as const;
export type OverdueAgingBucket = (typeof OVERDUE_AGING_BUCKETS)[number];

export interface PersonalTaskStats {
  /** completed (status=done) with completed_at in [from,to]. */
  completed: number;
  /** completed in the immediately-prior equal-length window (trend baseline). */
  completedPrev: number;
  /** completed created in [from,to] (context for the per-day chart). */
  created: number;
  /** completed / (completed + overdue-open), 0 when the denominator is 0. */
  completionRate: number;
  /** completed-before-due / completed-with-a-due-date, 0 when none had a due. */
  onTimeRate: number;
  /** open (non-terminal) tasks whose due_at is in the past, as of now. */
  overdueOpen: number;
  /** overdue-open tasks bucketed by age (OVERDUE_AGING_BUCKETS order). */
  aging: { bucket: OverdueAgingBucket; count: number }[];
  /** one row per local day in [from,to]. */
  perDay: { date: string; completed: number; created: number }[];
}

export interface PersonalFocusStats {
  totalSec: number;
  prevTotalSec: number;
  sessions: number;
  avgSessionSec: number;
  pomoCount: number;
  pomoCompletedCount: number;
  pomoCompletionRate: number;
}

export interface PersonalHabitStats {
  activeHabits: number;
  /** completed scheduled days / expected scheduled days over [from,to], 0..1. */
  adherence: number;
  /** best streak across the owner's active habits (all-time). */
  longestStreak: number;
  streakUnit: 'days' | 'weeks';
}

export interface PersonalStats {
  from: string;
  to: string;
  tasks: PersonalTaskStats;
  focus: PersonalFocusStats;
  habits: PersonalHabitStats;
  /** 0..100 composite (see personalStats.ts for the exact weighting). */
  achievementScore: number;
  cached: RollupCache;
}

// ---------------------------------------------------------------------------
// Project / Team KPI wire types (plan.md §9 — Project/Team)
// ---------------------------------------------------------------------------

export interface BurndownPoint {
  date: string;
  idealPoints: number;
  idealTasks: number;
  /** null for days after "today" — the actual line stops at the present. */
  remainingPoints: number | null;
  remainingTasks: number | null;
}

export interface VelocityPoint {
  sprintId: string;
  sprintName: string;
  committedPoints: number;
  completedPoints: number;
}

export interface DurationStat {
  avgHours: number;
  medianHours: number;
  count: number;
}

export interface ThroughputPoint {
  weekStart: string;
  count: number;
}

export interface CfdPoint {
  date: string;
  open: number;
  in_progress: number;
  review: number;
  done: number;
}

export interface WipRow {
  /** null = unassigned bucket. */
  assigneeId: string | null;
  count: number;
}

export interface AssigneeStatusRow {
  assigneeId: string | null;
  byStatus: Record<TaskStatus, number>;
  total: number;
  /** done with completed_at in [from,to]. */
  completedInRange: number;
}

/** Tasks created per member × status — feeds the RACI-style matrix (C role). */
export interface CreatorStatusRow {
  userId: string;
  byStatus: Record<TaskStatus, number>;
  total: number;
}

export interface ScopeStats {
  totalTasks: number;
  totalPoints: number;
  /** tasks currently in the sprint created after the sprint start date. */
  scopeAddedCount: number;
  scopeAddedPoints: number;
  /** tasks moved into this sprint from a different sprint. */
  carriedInCount: number;
}

export interface ProjectKpis {
  projectId: string;
  from: string;
  to: string;
  sprint: {
    id: string;
    name: string;
    startDate: string | null;
    endDate: string | null;
    status: 'planned' | 'active' | 'completed';
  } | null;
  /** empty when there is no selected/active sprint or it has no dates. */
  burndown: BurndownPoint[];
  velocity: VelocityPoint[];
  cycleTime: DurationStat;
  leadTime: DurationStat;
  throughput: ThroughputPoint[];
  cfd: CfdPoint[];
  wip: WipRow[];
  assigneeStatus: AssigneeStatusRow[];
  creatorStatus: CreatorStatusRow[];
  scope: ScopeStats;
  overdueCount: number;
  cached: RollupCache;
}

/** Helper: an empty per-status record (used by the frontend fallbacks). */
export function emptyStatusRecord(): Record<TaskStatus, number> {
  return Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
}
