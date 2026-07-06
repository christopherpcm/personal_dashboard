/**
 * Recurrence integration tests (plan.md §6.1 / §12): RRULE expansion in
 * today/next7, per-occurrence complete/skip, and due-date advancement for
 * BOTH repeat_from modes (due vs completion).
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

const dayKey = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);
const at9 = (offsetDays: number) => `${dayKey(offsetDays)}T09:00:00.000Z`;

describe.skipIf(!dbUrl)('recurrence (integration)', () => {
  let server: RunningServer;
  let base: string;
  let token: string;
  let ws: string;

  const createTask = async (body: Record<string, unknown>) => {
    const res = await api(base, token, 'POST', '/v1/tasks', { workspaceId: ws, body });
    expect(res.status).toBe(201);
    return res.body.task;
  };

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    token = await devLogin(base, 'recur@flowtick.dev', 'Recur');
    ws = await createWorkspaceViaApi(base, token, 'Recur WS');
  });

  afterAll(async () => {
    await server?.close();
  });

  it('rejects a malformed RRULE at validation time', async () => {
    const res = await api(base, token, 'POST', '/v1/tasks', {
      workspaceId: ws,
      body: { title: 'bad rule', recurrenceRrule: 'FREQ=BOGUS' },
    });
    expect(res.status).toBe(400);
  });

  it('expands occurrences in today/next7 and excludes completed ones', async () => {
    const task = await createTask({
      title: 'daily standup',
      dueAt: at9(0),
      recurrenceRrule: 'FREQ=DAILY',
      repeatFrom: 'due',
    });

    const today = await api(base, token, 'GET', '/v1/tasks?view=today&tz=UTC', {
      workspaceId: ws,
    });
    const todayEntries = today.body.tasks.filter((t: { id: string }) => t.id === task.id);
    expect(todayEntries).toHaveLength(1);
    expect(todayEntries[0].occurrenceDate).toBe(dayKey(0));

    // next7: one entry per day, today..today+7 inclusive = 8 entries
    const next7 = await api(base, token, 'GET', '/v1/tasks?view=next7&tz=UTC', {
      workspaceId: ws,
    });
    const entries = next7.body.tasks.filter((t: { id: string }) => t.id === task.id);
    expect(entries).toHaveLength(8);
    expect(entries.map((e: { occurrenceDate: string }) => e.occurrenceDate)).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7].map(dayKey),
    );

    // complete today's occurrence -> excluded from views, due advances
    const done = await api(
      base,
      token,
      'POST',
      `/v1/tasks/${task.id}/occurrences/${dayKey(0)}/complete`,
      { workspaceId: ws },
    );
    expect(done.status).toBe(200);
    expect(done.body.task.dueAt).toBe(at9(1));
    expect(done.body.task.status).toBe('open');

    const todayAfter = await api(base, token, 'GET', '/v1/tasks?view=today&tz=UTC', {
      workspaceId: ws,
    });
    expect(todayAfter.body.tasks.filter((t: { id: string }) => t.id === task.id)).toHaveLength(0);
    const next7After = await api(base, token, 'GET', '/v1/tasks?view=next7&tz=UTC', {
      workspaceId: ws,
    });
    const after = next7After.body.tasks.filter((t: { id: string }) => t.id === task.id);
    expect(after.map((e: { occurrenceDate: string }) => e.occurrenceDate)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map(dayKey),
    );

    // double-complete the same occurrence -> 409
    const again = await api(
      base,
      token,
      'POST',
      `/v1/tasks/${task.id}/occurrences/${dayKey(0)}/complete`,
      { workspaceId: ws },
    );
    expect(again.status).toBe(409);

    // occurrence rows persisted
    const rows = await server.deps
      .sql`select occurrence_date, status from task_occurrences where task_id = ${task.id}::uuid`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('completed');
    expect(String(rows[0]!.occurrence_date).slice(0, 10)).toBe(dayKey(0));
  });

  it('skip writes a skipped row and advances without completing', async () => {
    const task = await createTask({
      title: 'daily skip-me',
      dueAt: at9(0),
      recurrenceRrule: 'FREQ=DAILY',
      repeatFrom: 'due',
    });
    const res = await api(
      base,
      token,
      'POST',
      `/v1/tasks/${task.id}/occurrences/${dayKey(0)}/skip`,
      { workspaceId: ws },
    );
    expect(res.status).toBe(200);
    expect(res.body.task.dueAt).toBe(at9(1));
    expect(res.body.task.status).toBe('open');
    expect(res.body.task.completedAt).toBeNull();

    const rows = await server.deps
      .sql`select status, completed_at from task_occurrences where task_id = ${task.id}::uuid`;
    expect(rows[0]!.status).toBe('skipped');
    expect(rows[0]!.completed_at).toBeNull();

    const acts = await server.deps
      .sql`select action from activity_log where entity_id = ${task.id}::uuid order by created_at`;
    expect(acts.map((a) => a.action)).toEqual(['created', 'occurrence_skipped']);
  });

  it('repeat_from=due advances along the rule chain even when completed late', async () => {
    // Weekly on the due weekday, due 7 days ago -> next lands exactly +7 from due
    const task = await createTask({
      title: 'weekly by due',
      dueAt: at9(-7),
      recurrenceRrule: 'FREQ=WEEKLY',
      repeatFrom: 'due',
    });
    const res = await api(
      base,
      token,
      'POST',
      `/v1/tasks/${task.id}/occurrences/${dayKey(-7)}/complete`,
      { workspaceId: ws },
    );
    expect(res.status).toBe(200);
    // chain math: next occurrence is due+7d regardless of when it was completed
    expect(res.body.task.dueAt).toBe(at9(0));
  });

  it('repeat_from=completion advances from the completion instant', async () => {
    // Every 3 days, due 5 days ago, completed NOW -> next = today+3 at 09:00
    const task = await createTask({
      title: 'every 3 days by completion',
      dueAt: at9(-5),
      recurrenceRrule: 'FREQ=DAILY;INTERVAL=3',
      repeatFrom: 'completion',
    });
    const res = await api(
      base,
      token,
      'POST',
      `/v1/tasks/${task.id}/occurrences/${dayKey(-5)}/complete`,
      { workspaceId: ws },
    );
    expect(res.status).toBe(200);
    expect(res.body.task.dueAt).toBe(at9(3));
    expect(res.body.task.status).toBe('open');
  });

  it('checkbox-complete on a recurring task completes the CURRENT occurrence', async () => {
    const task = await createTask({
      title: 'daily checkbox',
      dueAt: at9(0),
      recurrenceRrule: 'FREQ=DAILY',
      repeatFrom: 'due',
    });
    const res = await api(base, token, 'POST', `/v1/tasks/${task.id}/complete`, {
      workspaceId: ws,
    });
    expect(res.status).toBe(200);
    // task is NOT closed; it advanced to tomorrow
    expect(res.body.task.status).toBe('open');
    expect(res.body.task.dueAt).toBe(at9(1));
    const rows = await server.deps
      .sql`select occurrence_date from task_occurrences where task_id = ${task.id}::uuid`;
    expect(rows).toHaveLength(1);
  });

  it('finishing the last occurrence (COUNT exhausted) closes the task', async () => {
    const task = await createTask({
      title: 'ends after one',
      dueAt: at9(0),
      recurrenceRrule: 'FREQ=DAILY;COUNT=1',
      repeatFrom: 'due',
    });
    const res = await api(
      base,
      token,
      'POST',
      `/v1/tasks/${task.id}/occurrences/${dayKey(0)}/complete`,
      { workspaceId: ws },
    );
    expect(res.status).toBe(200);
    expect(res.body.task.status).toBe('done');
    expect(res.body.task.completedAt).not.toBeNull();
  });

  it('occurrence endpoints reject non-recurring tasks and bad dates', async () => {
    const task = await createTask({ title: 'not recurring', dueAt: at9(0) });
    const res = await api(
      base,
      token,
      'POST',
      `/v1/tasks/${task.id}/occurrences/${dayKey(0)}/complete`,
      { workspaceId: ws },
    );
    expect(res.status).toBe(409);

    const bad = await api(
      base,
      token,
      'POST',
      `/v1/tasks/${task.id}/occurrences/not-a-date/complete`,
      { workspaceId: ws },
    );
    expect(bad.status).toBe(400);
  });
});
