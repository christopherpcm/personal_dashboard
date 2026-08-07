/**
 * Phase 6 numeric KPI tests (plan.md §9/§12): synthetic fixtures seeded
 * directly (tasks, activity_log transitions in the EXACT Wave-1 shapes,
 * sprints, focus_records, habits/logs), every computation asserted by hand.
 * Clock is injected (now = 2026-07-07T12:00Z) so all numbers are exact.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDb, createSql, type Db, type Sql } from '../src/client';
import { createWorkspace, ensureInbox, upsertUserFromClaims } from '../src/bootstrap';
import { withAdvisoryLock } from '../src/jobs';
import {
  computePersonalStats,
  computeProjectKpis,
  computeWorkspaceRollups,
  readRollupCache,
  userScopeKey,
  projectScopeKey,
} from '../src/stats';
import {
  activityLog,
  focusRecords,
  habitLogs,
  habits,
  lists,
  memberships,
  projectMembers,
  projects,
  sprints,
  taskAssignees,
  tasks,
} from '../src/schema';
import { and, eq } from 'drizzle-orm';

const dbUrl = inject('dbUrl');
const at = (iso: string) => new Date(iso);
const NOW = at('2026-07-07T12:00:00.000Z');

describe.skipIf(!dbUrl)('personal KPIs (real Postgres, injected clock)', () => {
  let sql: Sql;
  let db: Db;
  let wsId: string;
  let userA: string;
  let userB: string;

  beforeAll(async () => {
    sql = createSql(dbUrl, { max: 3 });
    db = createDb(sql);

    const a = await upsertUserFromClaims(db, { sub: 'stats-user-a', email: 'stats-a@flowtick.dev' });
    const b = await upsertUserFromClaims(db, { sub: 'stats-user-b', email: 'stats-b@flowtick.dev' });
    userA = a.id;
    userB = b.id;
    const ws = await createWorkspace(db, 'Stats WS', userA);
    wsId = ws.id;
    await db.insert(memberships).values({ workspaceId: wsId, userId: userB, role: 'member' });
    await ensureInbox(db, wsId, userB);

    const inboxOf = async (owner: string) => {
      const rows = await db
        .select({ id: lists.id })
        .from(lists)
        .where(and(eq(lists.workspaceId, wsId), eq(lists.ownerUserId, owner), eq(lists.isInbox, true)));
      const id = rows[0]?.id;
      if (!id) throw new Error('missing inbox');
      return id;
    };
    const inboxA = await inboxOf(userA);
    const inboxB = await inboxOf(userB);

    const task = (over: Partial<typeof tasks.$inferInsert>) => ({
      workspaceId: wsId,
      listId: inboxA,
      title: 't',
      createdBy: userA,
      createdAt: at('2026-06-29T08:00:00.000Z'),
      ...over,
    });
    await db.insert(tasks).values([
      // completed in range: 07-01 on time, 07-03 late, 07-03 no due
      task({ title: 't1', status: 'done', completedAt: at('2026-07-01T10:00:00Z'), dueAt: at('2026-07-01T12:00:00Z') }),
      task({ title: 't2', status: 'done', completedAt: at('2026-07-03T09:00:00Z'), dueAt: at('2026-07-02T12:00:00Z') }),
      task({ title: 't3', status: 'done', completedAt: at('2026-07-03T11:00:00Z') }),
      // overdue-open: 2.5d (1-3d bucket) and 17.5d (2w+ bucket)
      task({ title: 't4', status: 'open', dueAt: at('2026-07-05T00:00:00Z') }),
      task({ title: 't5', status: 'in_progress', dueAt: at('2026-06-20T00:00:00Z') }),
      // open with a future due date — NOT overdue
      task({ title: 't6', status: 'open', dueAt: at('2026-07-20T00:00:00Z') }),
      // completed in the PRIOR window (trend baseline)
      task({ title: 't7', status: 'done', completedAt: at('2026-06-20T10:00:00Z'), createdAt: at('2026-06-15T08:00:00Z') }),
      // user B's personal task — must NOT leak into A's stats
      task({ title: 'b1', listId: inboxB, createdBy: userB, status: 'done', completedAt: at('2026-07-02T10:00:00Z') }),
    ]);

    await db.insert(focusRecords).values([
      { workspaceId: wsId, userId: userA, type: 'pomo', startedAt: at('2026-07-01T09:00:00Z'), durationSec: 1500, completed: true },
      { workspaceId: wsId, userId: userA, type: 'pomo', startedAt: at('2026-07-02T09:00:00Z'), durationSec: 1500, completed: false },
      { workspaceId: wsId, userId: userA, type: 'stopwatch', startedAt: at('2026-07-03T09:00:00Z'), durationSec: 600, completed: true },
      // prior window
      { workspaceId: wsId, userId: userA, type: 'pomo', startedAt: at('2026-06-25T10:00:00Z'), durationSec: 300, completed: true },
      // user B's — must not leak
      { workspaceId: wsId, userId: userB, type: 'pomo', startedAt: at('2026-07-01T09:00:00Z'), durationSec: 9999, completed: true },
    ]);

    const habitRows = await db
      .insert(habits)
      .values({
        workspaceId: wsId,
        ownerUserId: userA,
        name: 'Daily habit',
        frequency: { type: 'daily' },
        createdAt: at('2026-06-30T08:00:00Z'),
      })
      .returning();
    const habitId = habitRows[0]!.id;
    await db.insert(habitLogs).values(
      ['2026-06-30', '2026-07-01', '2026-07-02', '2026-07-04', '2026-07-05', '2026-07-06'].map(
        (logDate) => ({ workspaceId: wsId, habitId, logDate, value: 1 }),
      ),
    );
  });

  afterAll(async () => {
    await sql?.end();
  });

  const opts = { from: at('2026-06-28T00:00:00.000Z'), to: NOW, tzOffsetMinutes: 0, now: NOW };

  it('computes every task metric exactly', async () => {
    const s = await computePersonalStats(db, wsId, userA, opts);
    expect(s.tasks.completed).toBe(3);
    expect(s.tasks.completedPrev).toBe(1);
    expect(s.tasks.created).toBe(6); // t1..t6 created 06-29; t7 earlier
    expect(s.tasks.overdueOpen).toBe(2);
    expect(s.tasks.completionRate).toBeCloseTo(3 / 5, 10);
    expect(s.tasks.onTimeRate).toBeCloseTo(1 / 2, 10); // t1 on time, t2 late, t3 no due
    expect(s.tasks.aging).toEqual([
      { bucket: '<=1d', count: 0 },
      { bucket: '1-3d', count: 1 }, // t4: 2.5 days overdue
      { bucket: '3-7d', count: 0 },
      { bucket: '1-2w', count: 0 },
      { bucket: '2w+', count: 1 }, // t5: 17.5 days overdue
    ]);
    // 10 local days 06-28..07-07, completions on 07-01 (1) and 07-03 (2)
    expect(s.tasks.perDay).toHaveLength(10);
    const byDay = Object.fromEntries(s.tasks.perDay.map((p) => [p.date, p]));
    expect(byDay['2026-07-01']!.completed).toBe(1);
    expect(byDay['2026-07-03']!.completed).toBe(2);
    expect(byDay['2026-06-29']!.created).toBe(6);
    expect(s.tasks.perDay.reduce((a, p) => a + p.completed, 0)).toBe(3);
  });

  it('computes focus totals + prior-window trend', async () => {
    const s = await computePersonalStats(db, wsId, userA, opts);
    expect(s.focus.totalSec).toBe(3600);
    expect(s.focus.sessions).toBe(3);
    expect(s.focus.avgSessionSec).toBe(1200);
    expect(s.focus.pomoCount).toBe(2);
    expect(s.focus.pomoCompletedCount).toBe(1);
    expect(s.focus.pomoCompletionRate).toBeCloseTo(0.5, 10);
    expect(s.focus.prevTotalSec).toBe(300);
  });

  it('computes habit adherence + longest streak', async () => {
    const s = await computePersonalStats(db, wsId, userA, opts);
    expect(s.habits.activeHabits).toBe(1);
    // expected days = habit creation 06-30 .. 07-07 (8); completed 6 of them
    expect(s.habits.adherence).toBeCloseTo(6 / 8, 10);
    // runs: 06-30..07-02 (3) and 07-04..07-06 (3, current via today-grace)
    expect(s.habits.longestStreak).toBe(3);
    expect(s.habits.streakUnit).toBe('days');
  });

  it('computes the composite achievement score per the documented formula', async () => {
    const s = await computePersonalStats(db, wsId, userA, opts);
    // 100 * (0.35*0.6 + 0.20*0.5 + 0.25*0.75 + 0.20*min(1, 3600/10/3600)) = 51.75
    expect(s.achievementScore).toBe(52);
  });

  it('never leaks another member’s personal data', async () => {
    const b = await computePersonalStats(db, wsId, userB, opts);
    expect(b.tasks.completed).toBe(1); // only b1
    expect(b.focus.totalSec).toBe(9999);
    expect(b.habits.activeHabits).toBe(0);
  });

  it('rolls personal scalars into stats_rollups and reads them back', async () => {
    const written = await computeWorkspaceRollups(db, wsId, NOW);
    expect(written).toBeGreaterThan(0);
    const cache = await readRollupCache(db, wsId, userScopeKey(userA));
    expect(cache.computedAt).not.toBeNull();
    // trailing 30 local days (06-08..07-07) include t7 -> 4 completions
    expect(cache.metrics.tasks_completed).toBe(4);
    expect(cache.metrics.overdue_open).toBe(2);
    // re-run upserts (PK conflict path) rather than duplicating rows
    await computeWorkspaceRollups(db, wsId, NOW);
    const again = await readRollupCache(db, wsId, userScopeKey(userA));
    expect(again.metrics.tasks_completed).toBe(4);
  });
});

describe.skipIf(!dbUrl)('project KPIs (burndown, velocity, cycle/lead, CFD, scope)', () => {
  let sql: Sql;
  let db: Db;
  let wsId: string;
  let padmin: string;
  let alice: string;
  let bob: string;
  let projectId: string;
  let s0Id: string;
  let sId: string;

  const sprintLite = () => ({
    id: sId,
    name: 'Sprint 1',
    startDate: '2026-07-01',
    endDate: '2026-07-10',
    status: 'active' as const,
  });

  beforeAll(async () => {
    sql = createSql(dbUrl, { max: 3 });
    db = createDb(sql);

    const pa = await upsertUserFromClaims(db, { sub: 'kpi-padmin', email: 'kpi-padmin@flowtick.dev' });
    const al = await upsertUserFromClaims(db, { sub: 'kpi-alice', email: 'kpi-alice@flowtick.dev' });
    const bo = await upsertUserFromClaims(db, { sub: 'kpi-bob', email: 'kpi-bob@flowtick.dev' });
    padmin = pa.id;
    alice = al.id;
    bob = bo.id;
    const ws = await createWorkspace(db, 'KPI WS', padmin);
    wsId = ws.id;
    await db.insert(memberships).values([
      { workspaceId: wsId, userId: alice, role: 'member' },
      { workspaceId: wsId, userId: bob, role: 'member' },
    ]);

    const proj = await db
      .insert(projects)
      .values({ workspaceId: wsId, name: 'KPI Project', key: 'KPI', leadUserId: padmin })
      .returning();
    projectId = proj[0]!.id;
    await db.insert(projectMembers).values(
      [padmin, alice, bob].map((userId) => ({ projectId, userId, workspaceId: wsId })),
    );

    const sprintRows = await db
      .insert(sprints)
      .values([
        { workspaceId: wsId, projectId, name: 'Sprint 0', startDate: '2026-06-10', endDate: '2026-06-24', status: 'completed' },
        { workspaceId: wsId, projectId, name: 'Sprint 1', startDate: '2026-07-01', endDate: '2026-07-10', status: 'active' },
      ])
      .returning();
    s0Id = sprintRows[0]!.id;
    sId = sprintRows[1]!.id;

    const task = (over: Partial<typeof tasks.$inferInsert>) => ({
      workspaceId: wsId,
      projectId,
      listId: null,
      title: 'p',
      createdBy: padmin,
      createdAt: at('2026-06-30T10:00:00Z'),
      ...over,
    });
    const inserted = await db
      .insert(tasks)
      .values([
        // Sprint 0 residue: velocity source (8 pts committed + completed)
        task({ title: 'ot1', sprintId: s0Id, estimatePoints: 8, status: 'done', completedAt: at('2026-06-20T10:00:00Z'), createdAt: at('2026-06-12T10:00:00Z'), assigneeId: alice }),
        // Sprint 1
        task({ title: 'pt1', sprintId: sId, estimatePoints: 5, status: 'done', completedAt: at('2026-07-04T10:00:00Z'), assigneeId: alice }),
        task({ title: 'pt2', sprintId: sId, estimatePoints: 3, status: 'done', completedAt: at('2026-07-06T10:00:00Z'), assigneeId: alice }),
        task({ title: 'pt3', sprintId: sId, estimatePoints: 2, status: 'open', createdAt: at('2026-07-03T09:00:00Z') }), // scope added mid-sprint
        task({ title: 'pt4', sprintId: sId, estimatePoints: 1, status: 'in_progress', assigneeId: bob }),
        task({ title: 'pt5', sprintId: sId, estimatePoints: 4, status: 'open', createdAt: at('2026-06-20T10:00:00Z') }), // carried in from Sprint 0
        // backlog, overdue
        task({ title: 'pb1', sprintId: null, status: 'open', dueAt: at('2026-07-01T00:00:00Z'), createdAt: at('2026-06-25T10:00:00Z') }),
      ])
      .returning({ id: tasks.id, title: tasks.title });
    const idOf = (title: string) => inserted.find((t) => t.title === title)!.id;

    // Keep the task_assignees invariant (primary assignee is also a member
    // of the full assignee set) for the fixture rows that set assigneeId.
    await db.insert(taskAssignees).values([
      { taskId: idOf('ot1'), userId: alice, workspaceId: wsId },
      { taskId: idOf('pt1'), userId: alice, workspaceId: wsId },
      { taskId: idOf('pt2'), userId: alice, workspaceId: wsId },
      { taskId: idOf('pt4'), userId: bob, workspaceId: wsId },
    ]);

    // activity_log transitions in the EXACT Wave-1 board-move shape
    const move = (taskId: string, iso: string, from: string, to: string) => ({
      workspaceId: wsId,
      entityType: 'task',
      entityId: taskId,
      actorId: padmin,
      action: 'task.moved',
      meta: { projectId, title: 'p', from: { status: from, sprintId: sId }, to: { status: to, sprintId: sId } },
      createdAt: at(iso),
    });
    await db.insert(activityLog).values([
      move(idOf('pt1'), '2026-07-02T10:00:00Z', 'open', 'in_progress'),
      move(idOf('pt1'), '2026-07-04T10:00:00Z', 'in_progress', 'done'),
      move(idOf('pt2'), '2026-07-03T10:00:00Z', 'open', 'in_progress'),
      move(idOf('pt2'), '2026-07-05T10:00:00Z', 'in_progress', 'review'),
      move(idOf('pt2'), '2026-07-06T10:00:00Z', 'review', 'done'),
      move(idOf('pt4'), '2026-07-05T09:00:00Z', 'open', 'in_progress'),
      // carried in: the Wave-1 sprint-change shape
      {
        workspaceId: wsId,
        entityType: 'task',
        entityId: idOf('pt5'),
        actorId: padmin,
        action: 'task.sprint_changed',
        meta: { projectId, title: 'p', from: s0Id, to: sId },
        createdAt: at('2026-07-02T08:00:00Z'),
      },
    ]);
  });

  afterAll(async () => {
    await sql?.end();
  });

  const opts = () => ({
    from: at('2026-07-01T00:00:00.000Z'),
    to: NOW,
    tzOffsetMinutes: 0,
    sprint: sprintLite(),
    now: NOW,
  });

  it('burndown: ideal line + actual remaining reconstructed from activity', async () => {
    const k = await computeProjectKpis(db, wsId, projectId, opts());
    expect(k.burndown).toHaveLength(10); // 07-01 .. 07-10

    const by = Object.fromEntries(k.burndown.map((p) => [p.date, p]));
    // scope: 5+3+2+1+4 = 15 points, 5 tasks
    expect(by['2026-07-01']).toMatchObject({ idealPoints: 15, remainingPoints: 13, remainingTasks: 4 }); // pt3 not created yet
    expect(by['2026-07-03']).toMatchObject({ remainingPoints: 15, remainingTasks: 5 }); // pt3 joins scope
    expect(by['2026-07-04']).toMatchObject({ idealPoints: 10, remainingPoints: 10, remainingTasks: 4 }); // pt1 done
    expect(by['2026-07-06']).toMatchObject({ remainingPoints: 7, remainingTasks: 3 }); // pt2 done
    expect(by['2026-07-07']).toMatchObject({ remainingPoints: 7, remainingTasks: 3 });
    // future days: ideal only
    expect(by['2026-07-08']!.remainingPoints).toBeNull();
    expect(by['2026-07-10']).toMatchObject({ idealPoints: 0, remainingPoints: null });
  });

  it('velocity: last completed sprints, committed vs completed points', async () => {
    const k = await computeProjectKpis(db, wsId, projectId, opts());
    expect(k.velocity).toEqual([
      { sprintId: s0Id, sprintName: 'Sprint 0', committedPoints: 8, completedPoints: 8 },
    ]);
  });

  it('cycle time (first in_progress -> done) and lead time (created -> done)', async () => {
    const k = await computeProjectKpis(db, wsId, projectId, opts());
    // pt1: 07-02T10 -> 07-04T10 = 48h; pt2: 07-03T10 -> 07-06T10 = 72h
    expect(k.cycleTime).toEqual({ avgHours: 60, medianHours: 60, count: 2 });
    // pt1: 06-30T10 -> 07-04T10 = 96h; pt2: 06-30T10 -> 07-06T10 = 144h
    expect(k.leadTime).toEqual({ avgHours: 120, medianHours: 120, count: 2 });
  });

  it('throughput per Monday-start week', async () => {
    const k = await computeProjectKpis(db, wsId, projectId, opts());
    expect(k.throughput).toEqual([
      { weekStart: '2026-06-29', count: 1 }, // pt1 done Sat 07-04
      { weekStart: '2026-07-06', count: 1 }, // pt2 done Mon 07-06
    ]);
  });

  it('CFD: per-day status counts with wontdo folded into done', async () => {
    const k = await computeProjectKpis(db, wsId, projectId, opts());
    expect(k.cfd).toHaveLength(7); // 07-01 .. 07-07 (today)
    expect(k.cfd[0]).toEqual({ date: '2026-07-01', open: 4, in_progress: 0, review: 0, done: 0 });
    const d5 = k.cfd.find((p) => p.date === '2026-07-05')!;
    expect(d5).toEqual({ date: '2026-07-05', open: 2, in_progress: 1, review: 1, done: 1 });
    const d7 = k.cfd.find((p) => p.date === '2026-07-07')!;
    expect(d7).toEqual({ date: '2026-07-07', open: 2, in_progress: 1, review: 0, done: 2 });
  });

  it('WIP per assignee (in_progress + review, current)', async () => {
    const k = await computeProjectKpis(db, wsId, projectId, opts());
    expect(k.wip).toEqual([{ assigneeId: bob, count: 1 }]);
  });

  it('assignee × status matrix + completed-in-range breakdown', async () => {
    const k = await computeProjectKpis(db, wsId, projectId, opts());
    const row = (id: string | null) => k.assigneeStatus.find((r) => r.assigneeId === id)!;
    expect(row(alice).byStatus.done).toBe(2);
    expect(row(alice).completedInRange).toBe(2);
    expect(row(bob).byStatus.in_progress).toBe(1);
    expect(row(null).byStatus.open).toBe(2);
    expect(k.creatorStatus).toEqual([
      {
        userId: padmin,
        byStatus: { open: 2, in_progress: 1, review: 0, done: 2, wontdo: 0 },
        total: 5,
      },
    ]);
  });

  it('scope change + spillover + overdue', async () => {
    const k = await computeProjectKpis(db, wsId, projectId, opts());
    expect(k.scope).toEqual({
      totalTasks: 5,
      totalPoints: 15,
      scopeAddedCount: 1, // pt3 created 07-03, after sprint start
      scopeAddedPoints: 2,
      carriedInCount: 1, // pt5 moved in from Sprint 0
    });
    expect(k.overdueCount).toBe(1); // pb1
  });

  it('project rollups land in stats_rollups', async () => {
    await computeWorkspaceRollups(db, wsId, NOW);
    const cache = await readRollupCache(db, wsId, projectScopeKey(projectId));
    expect(cache.computedAt).not.toBeNull();
    expect(cache.metrics.velocity_avg_points).toBe(8);
    expect(cache.metrics.overdue_count).toBe(1);
    expect(cache.metrics.wip_total).toBe(1);
  });

  it('advisory lock: two concurrent rollup schedulers -> exactly one runs', async () => {
    const sqlB = createSql(dbUrl, { max: 3 });
    try {
      let runs = 0;
      const body = async () => {
        runs += 1;
        await new Promise((r) => setTimeout(r, 300));
        return computeWorkspaceRollups(db, wsId, NOW);
      };
      const [a, b] = await Promise.all([
        withAdvisoryLock(sql, 'stats-rollup-test', body),
        withAdvisoryLock(sqlB, 'stats-rollup-test', body),
      ]);
      expect(runs).toBe(1);
      expect([a.ran, b.ran].sort()).toEqual([false, true]);
    } finally {
      await sqlB.end();
    }
  });
});
