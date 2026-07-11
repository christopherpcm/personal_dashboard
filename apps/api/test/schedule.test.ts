/**
 * Auto-scheduling integration tests (Wave 3): the disabled-by-default gate,
 * prefs round-trip, preview vs apply, proposalHash stale-guard + idempotence,
 * busy-block avoidance, clear, and caller/tenant isolation.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

const ENABLED_PREFS = {
  enabled: true,
  workdayStart: '00:00',
  workdayEnd: '23:59',
  workingDays: [0, 1, 2, 3, 4, 5, 6],
  minBlockMinutes: 30,
};

describe.skipIf(!dbUrl)('auto-scheduling (integration)', () => {
  let server: RunningServer;
  let base: string;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    tokenA = await devLogin(base, 'sched-a@flowtick.dev', 'Sched A');
    tokenB = await devLogin(base, 'sched-b@flowtick.dev', 'Sched B');
  });

  afterAll(async () => {
    await server?.close();
  });

  const inboxOf = async (token: string, ws: string): Promise<string> => {
    const lists = await api(base, token, 'GET', '/v1/lists', { workspaceId: ws });
    return lists.body.lists.find((l: { isInbox: boolean }) => l.isInbox).id as string;
  };

  const mkSized = async (
    token: string,
    ws: string,
    body: Record<string, unknown>,
    durationMinutes: number | null,
  ): Promise<string> => {
    const created = await api(base, token, 'POST', '/v1/tasks', { workspaceId: ws, body });
    expect(created.status).toBe(201);
    const id = created.body.task.id as string;
    if (durationMinutes !== null) {
      const patched = await api(base, token, 'PATCH', `/v1/tasks/${id}`, {
        workspaceId: ws,
        body: { durationMinutes },
      });
      expect(patched.status).toBe(200);
    }
    return id;
  };

  const getTask = async (token: string, ws: string, id: string) => {
    const res = await api(base, token, 'GET', `/v1/tasks/${id}`, { workspaceId: ws });
    expect(res.status).toBe(200);
    return res.body.task;
  };

  const enable = (token: string, ws: string) =>
    api(base, token, 'PATCH', '/v1/me/prefs', { workspaceId: ws, body: { autoSchedule: ENABLED_PREFS } });

  // Must run first: prefs are disabled by default (no PATCH yet).
  it('POST /schedule/auto is 403 while disabled (the default)', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched disabled');
    const res = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: false },
    });
    expect(res.status).toBe(403);
  });

  it('GET /me/prefs returns disabled defaults', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched defaults');
    const res = await api(base, tokenA, 'GET', '/v1/me/prefs', { workspaceId: ws });
    expect(res.status).toBe(200);
    expect(res.body.autoSchedule.enabled).toBe(false);
    expect(res.body.autoSchedule.workdayStart).toBe('09:00');
    expect(res.body.autoSchedule.minBlockMinutes).toBe(30);
  });

  it('PATCH /me/prefs enables the feature and persists across reads', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched enable');
    const patched = await enable(tokenA, ws);
    expect(patched.status).toBe(200);
    expect(patched.body.autoSchedule.enabled).toBe(true);
    const fetched = await api(base, tokenA, 'GET', '/v1/me/prefs', { workspaceId: ws });
    expect(fetched.body.autoSchedule.enabled).toBe(true);
    expect(fetched.body.autoSchedule.workdayEnd).toBe('23:59');
  });

  it('preview lists placements and writes nothing', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched preview');
    await enable(tokenA, ws);
    const inbox = await inboxOf(tokenA, ws);
    const t1 = await mkSized(tokenA, ws, { title: 'p1', listId: inbox }, 60);
    const t2 = await mkSized(tokenA, ws, { title: 'p2', listId: inbox }, 90);

    const res = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: false },
    });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(false);
    const placedIds = res.body.placements.map((p: { taskId: string }) => p.taskId);
    expect(placedIds).toContain(t1);
    expect(placedIds).toContain(t2);
    // Nothing written.
    expect((await getTask(tokenA, ws, t1)).startAt).toBeNull();
    expect((await getTask(tokenA, ws, t1)).autoScheduled).toBe(false);
  });

  it('apply writes start_at + auto_scheduled and echoes a matching proposalHash', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched apply');
    await enable(tokenA, ws);
    const inbox = await inboxOf(tokenA, ws);
    const t1 = await mkSized(tokenA, ws, { title: 'a1', listId: inbox }, 60);

    const preview = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: false },
    });
    const hash = preview.body.proposalHash as string;

    const applied = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: true, proposalHash: hash },
    });
    expect(applied.status).toBe(200);
    expect(applied.body.applied).toBe(true);

    const task = await getTask(tokenA, ws, t1);
    expect(task.startAt).not.toBeNull();
    expect(task.autoScheduled).toBe(true);
    // No prior due date → we assigned dueAt = start + duration.
    expect(task.dueAt).not.toBeNull();
  });

  it('rejects an apply carrying a stale proposalHash (409)', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched stale');
    await enable(tokenA, ws);
    const inbox = await inboxOf(tokenA, ws);
    await mkSized(tokenA, ws, { title: 's1', listId: inbox }, 60);
    const res = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: true, proposalHash: 'deadbeef' },
    });
    expect(res.status).toBe(409);
  });

  it('applying the same proposal twice is idempotent', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched idempotent');
    await enable(tokenA, ws);
    const inbox = await inboxOf(tokenA, ws);
    const t1 = await mkSized(tokenA, ws, { title: 'i1', listId: inbox }, 60);

    const applyOnce = async () => {
      const preview = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
        workspaceId: ws,
        body: { horizonDays: 7, apply: false },
      });
      const applied = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
        workspaceId: ws,
        body: { horizonDays: 7, apply: true, proposalHash: preview.body.proposalHash },
      });
      expect(applied.status).toBe(200);
      return (await getTask(tokenA, ws, t1)).startAt as string;
    };

    const first = await applyOnce();
    const second = await applyOnce();
    expect(second).toBe(first); // stable placement, no drift
  });

  it('packs around existing busy blocks', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched busy');
    await enable(tokenA, ws);
    const inbox = await inboxOf(tokenA, ws);

    const now = Date.now();
    const busyEnd = new Date(now + 2 * 3600_000);
    // A manually-timed task (start_at set, not auto) is a busy block, not a candidate.
    await api(base, tokenA, 'POST', '/v1/tasks', {
      workspaceId: ws,
      body: {
        title: 'meeting',
        listId: inbox,
        startAt: new Date(now - 3600_000).toISOString(),
        dueAt: busyEnd.toISOString(),
      },
    });
    const t1 = await mkSized(tokenA, ws, { title: 'work', listId: inbox }, 60);

    const res = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: false },
    });
    const placement = res.body.placements.find((p: { taskId: string }) => p.taskId === t1);
    expect(placement).toBeDefined();
    // The block must start at/after the busy window ends.
    expect(new Date(placement.start).getTime()).toBeGreaterThanOrEqual(busyEnd.getTime());
  });

  it('clear un-schedules every auto-scheduled task', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched clear');
    await enable(tokenA, ws);
    const inbox = await inboxOf(tokenA, ws);
    const t1 = await mkSized(tokenA, ws, { title: 'c1', listId: inbox }, 60);

    const preview = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: false },
    });
    await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: true, proposalHash: preview.body.proposalHash },
    });
    expect((await getTask(tokenA, ws, t1)).autoScheduled).toBe(true);

    const cleared = await api(base, tokenA, 'POST', '/v1/schedule/clear', { workspaceId: ws });
    expect(cleared.status).toBe(200);
    expect(cleared.body.cleared).toBeGreaterThanOrEqual(1);

    const task = await getTask(tokenA, ws, t1);
    expect(task.startAt).toBeNull();
    expect(task.autoScheduled).toBe(false);
  });

  it('only schedules the caller’s own tasks (user isolation within a workspace)', async () => {
    const ws = await createWorkspaceViaApi(base, tokenA, 'Sched isolation');
    await enable(tokenA, ws);
    // B joins the workspace and creates a sized task in B's personal inbox.
    await api(base, tokenA, 'POST', `/v1/workspaces/${ws}/invites`, {
      workspaceId: ws,
      body: { email: 'sched-b@flowtick.dev', role: 'member' },
    });
    await api(base, tokenB, 'GET', '/v1/workspaces');
    const bInbox = await inboxOf(tokenB, ws);
    const bTask = await mkSized(tokenB, ws, { title: 'b-private', listId: bInbox }, 60);

    const aInbox = await inboxOf(tokenA, ws);
    const aTask = await mkSized(tokenA, ws, { title: 'a-own', listId: aInbox }, 60);

    const preview = await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: false },
    });
    const seen = [
      ...preview.body.placements.map((p: { taskId: string }) => p.taskId),
      ...preview.body.unplaceable.map((u: { taskId: string }) => u.taskId),
    ];
    expect(seen).toContain(aTask);
    expect(seen).not.toContain(bTask);

    // Applying as A must not touch B's task.
    await api(base, tokenA, 'POST', '/v1/schedule/auto?tz=UTC', {
      workspaceId: ws,
      body: { horizonDays: 7, apply: true, proposalHash: preview.body.proposalHash },
    });
    expect((await getTask(tokenB, ws, bTask)).startAt).toBeNull();
    expect((await getTask(tokenB, ws, bTask)).autoScheduled).toBe(false);
  });
});
