/**
 * Wire types for /v1/stats/* and /v1/projects/:id/kpis (Phase 6).
 * Local to the web app — apps/web deliberately has no dependency on
 * @flowtick/shared in this wave (mirrors features/projects/types.ts).
 */
import type { ProjectTaskStatus, SprintStatus } from '../projects/types';

export interface RollupCache {
  computedAt: string | null;
  metrics: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Personal
// ---------------------------------------------------------------------------

export interface PersonalStats {
  from: string;
  to: string;
  tasks: {
    completed: number;
    completedPrev: number;
    created: number;
    completionRate: number;
    onTimeRate: number;
    overdueOpen: number;
    aging: { bucket: string; count: number }[];
    perDay: { date: string; completed: number; created: number }[];
  };
  focus: {
    totalSec: number;
    prevTotalSec: number;
    sessions: number;
    avgSessionSec: number;
    pomoCount: number;
    pomoCompletedCount: number;
    pomoCompletionRate: number;
  };
  habits: {
    activeHabits: number;
    adherence: number;
    longestStreak: number;
    streakUnit: 'days' | 'weeks';
  };
  achievementScore: number;
  cached: RollupCache;
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

export interface BurndownPoint {
  date: string;
  idealPoints: number;
  idealTasks: number;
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

export interface CfdPoint {
  date: string;
  open: number;
  in_progress: number;
  review: number;
  done: number;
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
    status: SprintStatus;
  } | null;
  burndown: BurndownPoint[];
  velocity: VelocityPoint[];
  cycleTime: DurationStat;
  leadTime: DurationStat;
  throughput: { weekStart: string; count: number }[];
  cfd: CfdPoint[];
  wip: { assigneeId: string | null; count: number }[];
  assigneeStatus: {
    assigneeId: string | null;
    byStatus: Record<ProjectTaskStatus, number>;
    total: number;
    completedInRange: number;
  }[];
  creatorStatus: {
    userId: string;
    byStatus: Record<ProjectTaskStatus, number>;
    total: number;
  }[];
  scope: {
    totalTasks: number;
    totalPoints: number;
    scopeAddedCount: number;
    scopeAddedPoints: number;
    carriedInCount: number;
  };
  overdueCount: number;
  cached: RollupCache;
}
