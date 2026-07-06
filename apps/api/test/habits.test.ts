/**
 * /v1/habits integration tests (plan.md §12 + Phase 5 gate): CRUD,
 * archive/restore, check-in upsert idempotency + un-checkin, heatmap data
 * correctness, frequency-aware streaks over HTTP, owner privacy, tenant
 * isolation, and the ids-only SSE event on check-in.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import {
  api,
  createWorkspaceViaApi,
  devLogin,
  issueTicket,
  SseTestClient,
  startTestServer,
} from './helpers';

const dbUrl = inject('dbUrl');

// Fixed anchor date used everywhere: 2026-07-06 is a Monday.
const TODAY = '2026-07-06';

describe.skipIf(!dbUrl)('habits API (integration)', () => {
  let server: RunningServer;
  let base: string;
  let tokenA: string; // owner
  let tokenB: string; // same-workspace member (must see nothing of A's)
  let wsX: string; // A's workspace, B is a member
  let wsY: string; // B's workspace (tenant isolation)

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    tokenA = await devLogin(base, 'habit-a@flowtick.dev', 'Habit A');
    tokenB = await devLogin(base, 'habit-b@flowtick.dev', 'Habit B');
    wsX = await createWorkspaceViaApi(base, tokenA, 'Habits X');
    wsY = await createWorkspaceViaApi(base, tokenB, 'Habits Y');
    // make B a member of X (invite matched on next authenticated request)
    await api(base, tokenA, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'habit-b@flowtick.dev', role: 'member' },
    });
    await api(base, tokenB, 'GET', '/v1/workspaces');
  });

  afterAll(async () => {
    await server?.close();
  });

  async function createHabit(token: string, ws: string, body: Record<string, unknown>) {
    const res = await api(base, token, 'POST', '/v1/habits', { workspaceId: ws, body });
    expect(res.status).toBe(201);
    return res.body.habit as { id: string; name: string };
  }

  it('CRUD: create, list, get, patch', async () => {
    const habit = await createHabit(tokenA, wsX, {
      name: 'Read',
      frequency: { type: 'daily' },
      icon: '📖',
      quantityGoal: 20,
    });

    const list = await api(base, tokenA, 'GET', '/v1/habits', { workspaceId: wsX });
    expect(list.status).toBe(200);
    expect(list.body.habits.map((h: { id: string }) => h.id)).toContain(habit.id);

    const got = await api(base, tokenA, 'GET', `/v1/habits/${habit.id}`, { workspaceId: wsX });
    expect(got.status).toBe(200);
    expect(got.body.habit.name).toBe('Read');
    expect(got.body.habit.quantityGoal).toBe(20);
    expect(got.body.habit.frequency).toEqual({ type: 'daily' });

    const patched = await api(base, tokenA, 'PATCH', `/v1/habits/${habit.id}`, {
      workspaceId: wsX,
      body: { name: 'Read books', frequency: { type: 'weekdays', weekdays: [1, 2, 3, 4, 5] } },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.habit.name).toBe('Read books');
    expect(patched.body.habit.frequency.type).toBe('weekdays');
  });

  it('rejects invalid frequency and bad check-in payloads with 400', async () => {
    const badFreq = await api(base, tokenA, 'POST', '/v1/habits', {
      workspaceId: wsX,
      body: { name: 'Bad', frequency: { type: 'weekdays', weekdays: [9] } },
    });
    expect(badFreq.status).toBe(400);
    expect(badFreq.body.error.code).toBe('invalid_request');

    const habit = await createHabit(tokenA, wsX, { name: 'Checkin target' });
    const badDate = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: 'not-a-date' },
    });
    expect(badDate.status).toBe(400);
  });

  it('check-in upsert is idempotent on (habit, date); un-checkin removes the row', async () => {
    const habit = await createHabit(tokenA, wsX, { name: 'Water', quantityGoal: 8 });

    const first = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: TODAY, value: 3, note: 'morning' },
    });
    expect(first.status).toBe(200);
    expect(first.body.log.value).toBe(3);

    // same (habit, date) again -> updated in place, still ONE row
    const second = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: TODAY, value: 8, note: 'evening' },
    });
    expect(second.status).toBe(200);
    expect(second.body.log.value).toBe(8);
    expect(second.body.log.id).toBe(first.body.log.id);

    const logs = await api(
      base,
      tokenA,
      'GET',
      `/v1/habits/logs?from=${TODAY}&to=${TODAY}`,
      { workspaceId: wsX },
    );
    const forHabit = logs.body.logs.filter((l: { habitId: string }) => l.habitId === habit.id);
    expect(forHabit).toHaveLength(1);
    expect(forHabit[0].value).toBe(8);
    expect(forHabit[0].note).toBe('evening');

    // un-checkin: value 0 deletes the row
    const removed = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: TODAY, value: 0 },
    });
    expect(removed.status).toBe(200);
    expect(removed.body.removed).toBe(true);
    expect(removed.body.log).toBeNull();

    const after = await api(
      base,
      tokenA,
      'GET',
      `/v1/habits/logs?from=${TODAY}&to=${TODAY}`,
      { workspaceId: wsX },
    );
    expect(
      after.body.logs.filter((l: { habitId: string }) => l.habitId === habit.id),
    ).toHaveLength(0);

    // un-checkin of a day that was never checked is a no-op, not an error
    const noop = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: '2026-07-01', value: 0 },
    });
    expect(noop.status).toBe(200);
    expect(noop.body.removed).toBe(false);
  });

  it('stats: streaks respect frequency; heatmap maps date -> value', async () => {
    // Mon-Fri habit: Thu + Fri checked, weekend unscheduled, today (Mon) unchecked
    const habit = await createHabit(tokenA, wsX, {
      name: 'Standup notes',
      frequency: { type: 'weekdays', weekdays: [1, 2, 3, 4, 5] },
    });
    for (const date of ['2026-07-02', '2026-07-03']) {
      const res = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
        workspaceId: wsX,
        body: { date, value: 1 },
      });
      expect(res.status).toBe(200);
    }

    const stats = await api(
      base,
      tokenA,
      'GET',
      `/v1/habits/${habit.id}/stats?today=${TODAY}`,
      { workspaceId: wsX },
    );
    expect(stats.status).toBe(200);
    const s = stats.body.stats;
    expect(s.currentStreak).toBe(2); // weekend gap did not break it
    expect(s.bestStreak).toBe(2);
    expect(s.streakUnit).toBe('days');
    expect(s.totalCheckins).toBe(2);
    // month of `today`: scheduled Jul 1,2,3,6 -> 2 completed of 4
    expect(s.monthlyRate).toBeCloseTo(0.5);
    expect(s.heatmap).toEqual({ '2026-07-02': 1, '2026-07-03': 1 });
  });

  it('stats: quantity goal — partial days do not count toward streaks', async () => {
    const habit = await createHabit(tokenA, wsX, {
      name: 'Pushups',
      frequency: { type: 'daily' },
      quantityGoal: 10,
    });
    // yesterday met the goal, day before was partial
    await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: '2026-07-04', value: 4 },
    });
    await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: '2026-07-05', value: 12 },
    });

    const stats = await api(
      base,
      tokenA,
      'GET',
      `/v1/habits/${habit.id}/stats?today=${TODAY}`,
      { workspaceId: wsX },
    );
    const s = stats.body.stats;
    expect(s.currentStreak).toBe(1); // only the 5th counts; today pending
    expect(s.totalCheckins).toBe(1);
    // heatmap still exposes RAW values (UI shows intensity)
    expect(s.heatmap['2026-07-04']).toBe(4);
    expect(s.heatmap['2026-07-05']).toBe(12);
  });

  it('archive/restore: archived habits leave the default list; check-in blocked', async () => {
    const habit = await createHabit(tokenA, wsX, { name: 'Old habit' });

    const archived = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/archive`, {
      workspaceId: wsX,
    });
    expect(archived.status).toBe(200);
    expect(archived.body.habit.archivedAt).not.toBeNull();

    const activeList = await api(base, tokenA, 'GET', '/v1/habits', { workspaceId: wsX });
    expect(activeList.body.habits.map((h: { id: string }) => h.id)).not.toContain(habit.id);

    const withArchived = await api(base, tokenA, 'GET', '/v1/habits?includeArchived=1', {
      workspaceId: wsX,
    });
    expect(withArchived.body.habits.map((h: { id: string }) => h.id)).toContain(habit.id);

    const blocked = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: TODAY },
    });
    expect(blocked.status).toBe(409);

    const restored = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/restore`, {
      workspaceId: wsX,
    });
    expect(restored.status).toBe(200);
    expect(restored.body.habit.archivedAt).toBeNull();

    const backAgain = await api(base, tokenA, 'GET', '/v1/habits', { workspaceId: wsX });
    expect(backAgain.body.habits.map((h: { id: string }) => h.id)).toContain(habit.id);
  });

  it('DELETE removes the habit (and its logs) for good', async () => {
    const habit = await createHabit(tokenA, wsX, { name: 'Doomed' });
    await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: TODAY },
    });

    const del = await api(base, tokenA, 'DELETE', `/v1/habits/${habit.id}`, {
      workspaceId: wsX,
    });
    expect(del.status).toBe(204);

    const gone = await api(base, tokenA, 'GET', `/v1/habits/${habit.id}`, { workspaceId: wsX });
    expect(gone.status).toBe(404);
    const logs = await api(
      base,
      tokenA,
      'GET',
      `/v1/habits/logs?from=${TODAY}&to=${TODAY}`,
      { workspaceId: wsX },
    );
    expect(
      logs.body.logs.filter((l: { habitId: string }) => l.habitId === habit.id),
    ).toHaveLength(0);
  });

  it('OWNER PRIVACY: user B (same workspace) gets 404/empty for A habits', async () => {
    const habit = await createHabit(tokenA, wsX, { name: 'A secret habit' });
    await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
      workspaceId: wsX,
      body: { date: TODAY },
    });

    // collection view: zero of A's rows
    const bList = await api(base, tokenB, 'GET', '/v1/habits?includeArchived=1', {
      workspaceId: wsX,
    });
    expect(bList.status).toBe(200);
    expect(bList.body.habits.some((h: { id: string }) => h.id === habit.id)).toBe(false);

    // every direct route: indistinguishable from nonexistent
    for (const [method, path, body] of [
      ['GET', `/v1/habits/${habit.id}`, undefined],
      ['PATCH', `/v1/habits/${habit.id}`, { name: 'hijack' }],
      ['DELETE', `/v1/habits/${habit.id}`, undefined],
      ['POST', `/v1/habits/${habit.id}/archive`, undefined],
      ['POST', `/v1/habits/${habit.id}/restore`, undefined],
      ['POST', `/v1/habits/${habit.id}/checkin`, { date: TODAY }],
      ['GET', `/v1/habits/${habit.id}/stats`, undefined],
    ] as const) {
      const res = await api(base, tokenB, method, path, { workspaceId: wsX, body });
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    }

    // B's logs view never includes A's check-ins
    const bLogs = await api(
      base,
      tokenB,
      'GET',
      `/v1/habits/logs?from=${TODAY}&to=${TODAY}`,
      { workspaceId: wsX },
    );
    expect(bLogs.status).toBe(200);
    expect(
      bLogs.body.logs.filter((l: { habitId: string }) => l.habitId === habit.id),
    ).toHaveLength(0);

    // and A's habit is untouched by B's attempts
    const still = await api(base, tokenA, 'GET', `/v1/habits/${habit.id}`, { workspaceId: wsX });
    expect(still.status).toBe(200);
    expect(still.body.habit.name).toBe('A secret habit');
  });

  it('TENANT ISOLATION: habit routes with a foreign X-Workspace-Id -> 403', async () => {
    for (const [method, path, body] of [
      ['GET', '/v1/habits', undefined],
      ['POST', '/v1/habits', { name: 'smuggled' }],
      ['GET', `/v1/habits/logs?from=${TODAY}&to=${TODAY}`, undefined],
    ] as const) {
      const res = await api(base, tokenA, method, path, { workspaceId: wsY, body });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect(Object.keys(res.body)).toEqual(['error']);
    }
  });

  it('publishes an ids-only habit.updated SSE event on check-in', async () => {
    const habit = await createHabit(tokenA, wsX, { name: 'SSE habit' });
    const { ticket } = await issueTicket(base, tokenA, wsX);
    const client = await SseTestClient.connect(`${base}/v1/events?ticket=${ticket}`);
    try {
      const res = await api(base, tokenA, 'POST', `/v1/habits/${habit.id}/checkin`, {
        workspaceId: wsX,
        body: { date: TODAY, value: 1 },
      });
      expect(res.status).toBe(200);

      const frame = await client.waitFor(
        (f) => f.event === 'habit.updated' && (f.data ?? '').includes(habit.id),
      );
      const data = JSON.parse(frame.data ?? '{}');
      expect(data.entity).toBe('habit');
      expect(data.entityId).toBe(habit.id);
      expect(data.workspaceId).toBe(wsX);
      // ids only — no habit document or log values on the wire
      expect(Object.keys(data).sort()).toEqual(
        ['entity', 'entityId', 'eventId', 'type', 'workspaceId'].sort(),
      );
    } finally {
      client.close();
    }
  });
});
