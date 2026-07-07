/**
 * /v1/focus integration tests (plan.md §12 + Phase 5 gate): record creation
 * with link guards, range listing, stats aggregation across day/week/month
 * windows (+ client tz offset), owner privacy, tenant isolation.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { schema } from '@flowtick/db';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('focus API (integration)', () => {
  let server: RunningServer;
  let base: string;
  let tokenA: string;
  let tokenB: string; // same-workspace member
  let wsX: string;
  let wsY: string; // B's own workspace
  let userAId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    tokenA = await devLogin(base, 'focus-a@flowtick.dev', 'Focus A');
    tokenB = await devLogin(base, 'focus-b@flowtick.dev', 'Focus B');
    wsX = await createWorkspaceViaApi(base, tokenA, 'Focus X');
    wsY = await createWorkspaceViaApi(base, tokenB, 'Focus Y');
    await api(base, tokenA, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'focus-b@flowtick.dev', role: 'member' },
    });
    await api(base, tokenB, 'GET', '/v1/workspaces');
    const me = await api(base, tokenA, 'GET', '/v1/me');
    userAId = me.body.user.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  async function postFocus(token: string, ws: string, body: Record<string, unknown>) {
    return api(base, token, 'POST', '/v1/focus', { workspaceId: ws, body });
  }

  it('records pomo and stopwatch sessions; deterministic stats across buckets', async () => {
    // Fixed instants (UTC): Sat Jul 4, Sun Jul 5, Mon Jul 6 2026.
    const sessions = [
      { type: 'pomo', startedAt: '2026-07-04T10:00:00Z', durationSec: 1500, completed: true },
      { type: 'pomo', startedAt: '2026-07-04T11:00:00Z', durationSec: 900, completed: false },
      { type: 'stopwatch', startedAt: '2026-07-05T09:00:00Z', durationSec: 600, completed: true },
      { type: 'pomo', startedAt: '2026-07-06T08:00:00Z', durationSec: 1500, completed: true },
    ];
    for (const s of sessions) {
      const res = await postFocus(tokenA, wsX, s);
      expect(res.status).toBe(201);
      expect(res.body.record.durationSec).toBe(s.durationSec);
    }

    const window = 'from=2026-07-04T00:00:00Z&to=2026-07-06T23:59:59Z';

    // day buckets
    const day = await api(base, tokenA, 'GET', `/v1/focus/stats?${window}&bucket=day`, {
      workspaceId: wsX,
    });
    expect(day.status).toBe(200);
    const d = day.body.stats;
    expect(d.totalSec).toBe(4500);
    expect(d.sessions).toBe(4);
    expect(d.avgSessionSec).toBe(1125);
    expect(d.pomoCount).toBe(3);
    expect(d.pomoCompletedCount).toBe(2);
    expect(d.pomoCompletionRate).toBeCloseTo(2 / 3);
    expect(d.trend).toEqual([
      { bucketStart: '2026-07-04', totalSec: 2400, sessions: 2 },
      { bucketStart: '2026-07-05', totalSec: 600, sessions: 1 },
      { bucketStart: '2026-07-06', totalSec: 1500, sessions: 1 },
    ]);

    // week buckets (ISO Monday start: Jul 4+5 -> week of Jun 29; Jul 6 -> its own)
    const week = await api(base, tokenA, 'GET', `/v1/focus/stats?${window}&bucket=week`, {
      workspaceId: wsX,
    });
    expect(week.body.stats.trend).toEqual([
      { bucketStart: '2026-06-29', totalSec: 3000, sessions: 3 },
      { bucketStart: '2026-07-06', totalSec: 1500, sessions: 1 },
    ]);

    // month bucket
    const month = await api(base, tokenA, 'GET', `/v1/focus/stats?${window}&bucket=month`, {
      workspaceId: wsX,
    });
    expect(month.body.stats.trend).toEqual([
      { bucketStart: '2026-07-01', totalSec: 4500, sessions: 4 },
    ]);
  });

  it('tzOffsetMinutes shifts bucket boundaries to the client local day', async () => {
    // 23:30 UTC lands on the NEXT local day for a UTC+2 client.
    const res = await postFocus(tokenA, wsX, {
      type: 'stopwatch',
      startedAt: '2026-07-10T23:30:00Z',
      durationSec: 300,
      completed: true,
    });
    expect(res.status).toBe(201);
    const window = 'from=2026-07-10T00:00:00Z&to=2026-07-11T23:59:59Z';

    const utc = await api(base, tokenA, 'GET', `/v1/focus/stats?${window}&bucket=day`, {
      workspaceId: wsX,
    });
    expect(utc.body.stats.trend).toEqual([
      { bucketStart: '2026-07-10', totalSec: 300, sessions: 1 },
    ]);

    const shifted = await api(
      base,
      tokenA,
      'GET',
      `/v1/focus/stats?${window}&bucket=day&tzOffsetMinutes=120`,
      { workspaceId: wsX },
    );
    expect(shifted.body.stats.trend).toEqual([
      { bucketStart: '2026-07-11', totalSec: 300, sessions: 1 },
    ]);
  });

  it('lists records newest-first with range + limit', async () => {
    const list = await api(
      base,
      tokenA,
      'GET',
      '/v1/focus?from=2026-07-04T00:00:00Z&to=2026-07-06T23:59:59Z&limit=3',
      { workspaceId: wsX },
    );
    expect(list.status).toBe(200);
    expect(list.body.records).toHaveLength(3);
    const starts = list.body.records.map((r: { startedAt: string }) => r.startedAt);
    expect(starts).toEqual([...starts].sort().reverse()); // descending
    expect(starts[0]).toContain('2026-07-06');
  });

  it('stats window with zero records returns zeros (no NaN)', async () => {
    const res = await api(
      base,
      tokenA,
      'GET',
      '/v1/focus/stats?from=2020-01-01T00:00:00Z&to=2020-01-02T00:00:00Z',
      { workspaceId: wsX },
    );
    expect(res.status).toBe(200);
    const s = res.body.stats;
    expect(s.totalSec).toBe(0);
    expect(s.sessions).toBe(0);
    expect(s.avgSessionSec).toBe(0);
    expect(s.pomoCompletionRate).toBe(0);
    expect(s.trend).toEqual([]);
  });

  it('validates payloads and link targets', async () => {
    // duration must be a positive integer
    const zero = await postFocus(tokenA, wsX, {
      type: 'pomo',
      startedAt: '2026-07-06T10:00:00Z',
      durationSec: 0,
      completed: true,
    });
    expect(zero.status).toBe(400);

    // cannot link both a task and a habit
    const both = await postFocus(tokenA, wsX, {
      type: 'pomo',
      startedAt: '2026-07-06T10:00:00Z',
      durationSec: 60,
      completed: true,
      taskId: '00000000-0000-4000-8000-000000000001',
      habitId: '00000000-0000-4000-8000-000000000002',
    });
    expect(both.status).toBe(400);

    // ghost task id -> 404
    const ghost = await postFocus(tokenA, wsX, {
      type: 'pomo',
      startedAt: '2026-07-06T10:00:00Z',
      durationSec: 60,
      completed: true,
      taskId: '00000000-0000-4000-8000-000000000003',
    });
    expect(ghost.status).toBe(404);
  });

  it('links to own tasks and habits; foreign links are 404', async () => {
    // A's habit link works
    const habitRes = await api(base, tokenA, 'POST', '/v1/habits', {
      workspaceId: wsX,
      body: { name: 'Focus-linked habit' },
    });
    const habitId = habitRes.body.habit.id as string;
    const habitLink = await postFocus(tokenA, wsX, {
      type: 'pomo',
      startedAt: '2026-07-06T12:00:00Z',
      durationSec: 60,
      completed: true,
      habitId,
    });
    expect(habitLink.status).toBe(201);
    expect(habitLink.body.record.habitId).toBe(habitId);

    // A's own-list task link works (task inserted directly; tasks API is
    // built by a sibling phase — read-only usage of the tasks tables here)
    const lists = await api(base, tokenA, 'GET', '/v1/lists', { workspaceId: wsX });
    const inboxId = lists.body.lists.find((l: { isInbox: boolean }) => l.isInbox).id as string;
    const taskRows = await server.deps.db
      .insert(schema.tasks)
      .values({ workspaceId: wsX, listId: inboxId, title: 'Deep work', createdBy: userAId })
      .returning();
    const taskId = taskRows[0]!.id;
    const taskLink = await postFocus(tokenA, wsX, {
      type: 'stopwatch',
      startedAt: '2026-07-06T13:00:00Z',
      durationSec: 120,
      completed: true,
      taskId,
    });
    expect(taskLink.status).toBe(201);
    expect(taskLink.body.record.taskId).toBe(taskId);

    // B cannot link A's habit or A's personal task (owner privacy)
    const bHabit = await postFocus(tokenB, wsX, {
      type: 'pomo',
      startedAt: '2026-07-06T14:00:00Z',
      durationSec: 60,
      completed: true,
      habitId,
    });
    expect(bHabit.status).toBe(404);
    const bTask = await postFocus(tokenB, wsX, {
      type: 'pomo',
      startedAt: '2026-07-06T14:00:00Z',
      durationSec: 60,
      completed: true,
      taskId,
    });
    expect(bTask.status).toBe(404);
  });

  it('OWNER PRIVACY: user B (same workspace) sees none of A focus data', async () => {
    const bList = await api(base, tokenB, 'GET', '/v1/focus', { workspaceId: wsX });
    expect(bList.status).toBe(200);
    expect(bList.body.records).toEqual([]);

    const bStats = await api(
      base,
      tokenB,
      'GET',
      '/v1/focus/stats?from=2026-07-01T00:00:00Z&to=2026-07-31T23:59:59Z',
      { workspaceId: wsX },
    );
    expect(bStats.status).toBe(200);
    expect(bStats.body.stats.sessions).toBe(0);
    expect(bStats.body.stats.totalSec).toBe(0);
  });

  it('TENANT ISOLATION: focus routes with a foreign X-Workspace-Id -> 403', async () => {
    for (const [method, path, body] of [
      ['GET', '/v1/focus', undefined],
      ['GET', '/v1/focus/stats', undefined],
      [
        'POST',
        '/v1/focus',
        { type: 'pomo', startedAt: '2026-07-06T10:00:00Z', durationSec: 60, completed: true },
      ],
    ] as const) {
      const res = await api(base, tokenA, method, path, { workspaceId: wsY, body });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect(Object.keys(res.body)).toEqual(['error']);
    }
  });
});
