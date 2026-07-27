/**
 * stats_rollups cache writer/reader (plan.md §9: expensive aggregates cached
 * by an advisory-locked cron every 15 min + on-demand refresh).
 *
 * Row shape: (workspace_id, scope, period, metric, value, computed_at) with
 * PK (workspace_id, scope, period, metric) — recomputes are idempotent
 * upserts.
 *
 * Scopes written:
 *   user:<userId>       personal scalars over the trailing 30 days
 *   project:<projectId> project scalars (velocity avg, cycle/lead avg,
 *                       weekly throughput avg, overdue, WIP) over 30 days
 * Period key: '30d'.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { RollupCache } from '@flowtick/shared';
import type { Db } from '../client';
import { memberships, projects, statsRollups, workspaces } from '../schema';
import { computePersonalStats, defaultPersonalRange } from './personalStats';
import { computeProjectKpis } from './projectKpis';

export const ROLLUP_PERIOD = '30d';

export function userScopeKey(userId: string): string {
  return `user:${userId}`;
}

export function projectScopeKey(projectId: string): string {
  return `project:${projectId}`;
}

async function upsertMetrics(
  db: Db,
  workspaceId: string,
  scope: string,
  metrics: Record<string, number>,
  computedAt: Date,
): Promise<void> {
  const rows = Object.entries(metrics).map(([metric, value]) => ({
    workspaceId,
    scope,
    period: ROLLUP_PERIOD,
    metric,
    value: Number.isFinite(value) ? value : 0,
    computedAt,
  }));
  if (rows.length === 0) return;
  await db
    .insert(statsRollups)
    .values(rows)
    .onConflictDoUpdate({
      target: [statsRollups.workspaceId, statsRollups.scope, statsRollups.period, statsRollups.metric],
      set: {
        value: sql`excluded.value`,
        computedAt,
      },
    });
}

/** Recompute + upsert every rollup for ONE workspace. Returns rows written. */
export async function computeWorkspaceRollups(
  db: Db,
  workspaceId: string,
  now = new Date(),
): Promise<number> {
  const { from, to } = defaultPersonalRange(now, 0);
  let written = 0;

  // ---- personal scalars, one scope per member -------------------------
  const members = await db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), isNull(memberships.removedAt)));

  for (const member of members) {
    const stats = await computePersonalStats(db, workspaceId, member.userId, {
      from,
      to,
      tzOffsetMinutes: 0,
      now,
    });
    const metrics = {
      tasks_completed: stats.tasks.completed,
      completion_rate: stats.tasks.completionRate,
      on_time_rate: stats.tasks.onTimeRate,
      overdue_open: stats.tasks.overdueOpen,
      focus_sec: stats.focus.totalSec,
      habit_adherence: stats.habits.adherence,
      achievement_score: stats.achievementScore,
    };
    await upsertMetrics(db, workspaceId, userScopeKey(member.userId), metrics, now);
    written += Object.keys(metrics).length;
  }

  // ---- project scalars, one scope per (non-deleted) project -----------
  const projectRows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.workspaceId, workspaceId));

  for (const project of projectRows) {
    const kpis = await computeProjectKpis(db, workspaceId, project.id, {
      from,
      to,
      tzOffsetMinutes: 0,
      sprint: null,
      now,
    });
    const velocityAvg =
      kpis.velocity.length > 0
        ? kpis.velocity.reduce((a, v) => a + v.completedPoints, 0) / kpis.velocity.length
        : 0;
    const weeks = Math.max(1, kpis.throughput.length);
    const metrics = {
      velocity_avg_points: velocityAvg,
      cycle_time_avg_hours: kpis.cycleTime.avgHours,
      lead_time_avg_hours: kpis.leadTime.avgHours,
      throughput_week_avg: kpis.throughput.reduce((a, t) => a + t.count, 0) / weeks,
      overdue_count: kpis.overdueCount,
      wip_total: kpis.wip.reduce((a, w) => a + w.count, 0),
    };
    await upsertMetrics(db, workspaceId, projectScopeKey(project.id), metrics, now);
    written += Object.keys(metrics).length;
  }

  return written;
}

/** Recompute rollups for EVERY workspace (the 15-min cron body). */
export async function computeAllRollups(db: Db, now = new Date()): Promise<number> {
  const rows = await db.select({ id: workspaces.id }).from(workspaces);
  let written = 0;
  for (const ws of rows) {
    written += await computeWorkspaceRollups(db, ws.id, now);
  }
  return written;
}

/** Read the cached scalars for one scope (dashboards show them + their age). */
export async function readRollupCache(
  db: Db,
  workspaceId: string,
  scope: string,
): Promise<RollupCache> {
  const rows = await db
    .select({
      metric: statsRollups.metric,
      value: statsRollups.value,
      computedAt: statsRollups.computedAt,
    })
    .from(statsRollups)
    .where(
      and(
        eq(statsRollups.workspaceId, workspaceId),
        eq(statsRollups.scope, scope),
        eq(statsRollups.period, ROLLUP_PERIOD),
      ),
    );
  let computedAt: Date | null = null;
  const metrics: Record<string, number> = {};
  for (const row of rows) {
    metrics[row.metric] = row.value;
    if (computedAt === null || row.computedAt > computedAt) computedAt = row.computedAt;
  }
  return { computedAt: computedAt ? computedAt.toISOString() : null, metrics };
}
