/**
 * Reminders (plan.md §6.5): CRUD nested under tasks with task visibility,
 * relative offsets, the idempotent dispatcher (notification + SSE + Web Push
 * + dead-subscription pruning + two-scheduler concurrency), and the daily
 * "Plan your day" digest.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import webpush from 'web-push';
import { createDb, createSql } from '@flowtick/db';
import type { Db, Sql } from '@flowtick/db';
import { runDailyDigest, runReminderDispatch } from '../src/jobs/notifyJobs';
import { configurePushService, resetPushService } from '../src/notify/pushService';
import { configureEmailService, resetEmailService } from '../src/notify/emailService';
import type { RunningServer } from '../src/server';
import { api, issueTicket, SseTestClient, startTestServer } from './helpers';
import {
  createProjectTaskViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';
import { createPersonalTaskViaApi } from './notifyHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('reminders + dispatcher + digest (integration)', () => {
  let server: RunningServer;
  let base: string;
  let sql: Sql;
  let db: Db;
  let sqlB: Sql;
  let dbB: Db;
  let fx: ProjectFixture;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl, { max: 3 });
    db = createDb(sql);
    sqlB = createSql(dbUrl, { max: 3 });
    dbB = createDb(sqlB);
    fx = await setupProjectFixture(base, 'rem');
  });

  afterAll(async () => {
    resetPushService();
    resetEmailService();
    await server?.close();
    await sql?.end({ timeout: 5 });
    await sqlB?.end({ timeout: 5 });
  });

  it('CRUD: absolute + relative reminders on an own personal task', async () => {
    const due = new Date(Date.now() + 60 * 60_000).toISOString();
    const task = await createPersonalTaskViaApi(base, fx.member, fx.ws, {
      title: 'water plants',
      dueAt: due,
    });

    const absolute = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { remindAt: due, channel: 'inapp' },
    });
    expect(absolute.status).toBe(201);
    expect(absolute.body.reminder.offsetMinutes).toBeNull();

    const relative = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { minutesBefore: 30, channel: 'push' },
    });
    expect(relative.status).toBe(201);
    expect(relative.body.reminder.offsetMinutes).toBe(30);
    expect(new Date(relative.body.reminder.remindAt).getTime()).toBe(
      new Date(due).getTime() - 30 * 60_000,
    );

    const list = await api(base, fx.member.token, 'GET', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
    });
    expect(list.status).toBe(200);
    expect(list.body.reminders).toHaveLength(2);

    const del = await api(
      base,
      fx.member.token,
      'DELETE',
      `/v1/reminders/${absolute.body.reminder.id}`,
      { workspaceId: fx.ws },
    );
    expect(del.status).toBe(204);
    const after = await api(base, fx.member.token, 'GET', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
    });
    expect(after.body.reminders).toHaveLength(1);
  });

  it('validation: neither remindAt nor minutesBefore -> 400; relative without due date -> 400', async () => {
    const task = await createPersonalTaskViaApi(base, fx.member, fx.ws, { title: 'no due date' });
    const empty = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { channel: 'inapp' },
    });
    expect(empty.status).toBe(400);

    const relative = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { minutesBefore: 5 },
    });
    expect(relative.status).toBe(400);
  });

  it('VISIBILITY: reminders on personal tasks are invisible to other users (404)', async () => {
    const due = new Date(Date.now() + 30 * 60_000).toISOString();
    const task = await createPersonalTaskViaApi(base, fx.member, fx.ws, {
      title: 'private reminder target',
      dueAt: due,
    });
    const created = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { minutesBefore: 0 },
    });
    expect(created.status).toBe(201);

    // same-workspace other member: task (and its reminders) look absent
    const spyList = await api(base, fx.lead.token, 'GET', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
    });
    expect(spyList.status).toBe(404);
    const spyCreate = await api(base, fx.lead.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { minutesBefore: 5 },
    });
    expect(spyCreate.status).toBe(404);
    const spyDelete = await api(
      base,
      fx.lead.token,
      'DELETE',
      `/v1/reminders/${created.body.reminder.id}`,
      { workspaceId: fx.ws },
    );
    expect(spyDelete.status).toBe(404);

    // and the row is untouched
    const still = await api(base, fx.member.token, 'GET', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
    });
    expect(still.body.reminders).toHaveLength(1);
  });

  it('project tasks: members can manage reminders, non-members get 404', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Reminder project',
      key: 'REM',
    });
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, project.id, {
      title: 'project reminder task',
    });

    const byLead = await api(base, fx.lead.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { remindAt: new Date(Date.now() + 600_000).toISOString() },
    });
    expect(byLead.status).toBe(201);

    const byOutsider = await api(
      base,
      fx.outsider.token,
      'POST',
      `/v1/tasks/${task.id}/reminders`,
      { workspaceId: fx.ws, body: { remindAt: new Date().toISOString() } },
    );
    expect(byOutsider.status).toBe(404);
  });

  it('DISPATCH: due reminder -> notification row + SSE notification.created + no double-send', async () => {
    const due = new Date(Date.now() - 5 * 60_000).toISOString(); // already due
    const task = await createPersonalTaskViaApi(base, fx.member, fx.ws, {
      title: 'dispatch me',
      dueAt: due,
    });
    const created = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { remindAt: due },
    });
    expect(created.status).toBe(201);

    const { ticket } = await issueTicket(base, fx.member.token, fx.ws);
    const client = await SseTestClient.connect(`${base}/v1/events?ticket=${ticket}`);
    try {
      const result = await runReminderDispatch({ sql, db });
      expect(result.notified).toBeGreaterThanOrEqual(1);

      await client.waitFor((f) => f.event === 'notification.created');

      const list = await api(base, fx.member.token, 'GET', '/v1/notifications?unread=1', {
        workspaceId: fx.ws,
      });
      const mine = list.body.notifications.filter(
        (n: { type: string; payload: { taskId?: string } }) =>
          n.type === 'reminder' && n.payload.taskId === task.id,
      );
      expect(mine).toHaveLength(1);
      expect(mine[0].payload.title).toBe('dispatch me');
      expect(mine[0].payload.listId).toBe(task.listId);

      // a second dispatcher run claims nothing new for this task
      await runReminderDispatch({ sql, db });
      const again = await api(base, fx.member.token, 'GET', '/v1/notifications', {
        workspaceId: fx.ws,
      });
      const mineAgain = again.body.notifications.filter(
        (n: { type: string; payload: { taskId?: string } }) =>
          n.type === 'reminder' && n.payload.taskId === task.id,
      );
      expect(mineAgain).toHaveLength(1);
    } finally {
      client.close();
    }
  });

  it('CONCURRENCY: two dispatchers over 20 due reminders -> exactly 20 notifications', async () => {
    const due = new Date(Date.now() - 60_000).toISOString();
    const task = await createPersonalTaskViaApi(base, fx.member, fx.ws, {
      title: 'burst reminders',
      dueAt: due,
    });
    for (let i = 0; i < 20; i += 1) {
      const res = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
        workspaceId: fx.ws,
        body: { remindAt: due },
      });
      expect(res.status).toBe(201);
    }

    const [a, b] = await Promise.all([
      runReminderDispatch({ sql, db }),
      runReminderDispatch({ sql: sqlB, db: dbB }),
    ]);
    expect(a.claimed + b.claimed).toBeGreaterThanOrEqual(20);

    const rows = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and type = 'reminder'
        and payload->>'taskId' = ${task.id}
    `;
    expect(rows.length).toBe(20); // each reminder notified exactly once
  });

  it('PUSH: push-channel reminder sends Web Push; 410 prunes the dead subscription', async () => {
    const keys = webpush.generateVAPIDKeys();
    const sent: Array<{ endpoint: string; payload: unknown }> = [];
    let failNext = false;
    configurePushService({
      vapidPublicKey: keys.publicKey,
      send: async (subscription, payload) => {
        if (failNext) {
          const err = Object.assign(new Error('gone'), { statusCode: 410 });
          throw err;
        }
        sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
        return { statusCode: 201 };
      },
    });

    const endpoint = 'https://push.example.com/rem-device-1';
    const sub = await api(base, fx.member.token, 'POST', '/v1/push/subscribe', {
      workspaceId: fx.ws,
      body: { endpoint, keys: { p256dh: 'k1', auth: 'a1' } },
    });
    expect(sub.status).toBe(201);

    const due = new Date(Date.now() - 60_000).toISOString();
    const task = await createPersonalTaskViaApi(base, fx.member, fx.ws, {
      title: 'push me',
      dueAt: due,
    });
    await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { remindAt: due, channel: 'push' },
    });
    await runReminderDispatch({ sql, db });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.endpoint).toBe(endpoint);
    expect(sent[0]?.payload).toMatchObject({ title: 'FlowTick reminder', body: 'push me' });

    // dead endpoint: next send gets 410 -> subscription pruned
    failNext = true;
    await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/reminders`, {
      workspaceId: fx.ws,
      body: { remindAt: due, channel: 'push' },
    });
    await runReminderDispatch({ sql, db });

    const remaining = await sql`
      select id from push_subscriptions where endpoint = ${endpoint}
    `;
    expect(remaining.length).toBe(0);
    resetPushService();
  });

  it('DIGEST: one "Plan your day" per user per day, gated by the per-user hour', async () => {
    // The member has overdue tasks from earlier tests — move their digest
    // hour to 23 so a noon run must skip them (hour gating assertion).
    await sql`
      update users set prefs = jsonb_set(coalesce(prefs, '{}'), '{digestHour}', '23')
      where id = ${fx.member.id}
    `;

    // These users have no users.timezone, so the digest evaluates them in UTC
    // (the documented fallback). Build the clock in UTC terms too — using LOCAL
    // setHours made this test depend on the machine's zone, which only passed
    // before because the job read the server's local hour.
    const now = new Date();
    now.setUTCHours(12, 0, 0, 0); // past the default 8am send hour, in UTC
    const todayDue = new Date(now);
    todayDue.setUTCHours(15, 0, 0, 0);
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    // deterministic counts for the outsider (their only personal tasks)
    await createPersonalTaskViaApi(base, fx.outsider, fx.ws, {
      title: 'digest due today',
      dueAt: todayDue.toISOString(),
    });
    await createPersonalTaskViaApi(base, fx.outsider, fx.ws, {
      title: 'digest overdue 1',
      dueAt: yesterday.toISOString(),
    });
    await createPersonalTaskViaApi(base, fx.outsider, fx.ws, {
      title: 'digest overdue 2',
      dueAt: yesterday.toISOString(),
    });

    await runDailyDigest({ sql, db }, now);

    const list = await api(base, fx.outsider.token, 'GET', '/v1/notifications', {
      workspaceId: fx.ws,
    });
    const digests = list.body.notifications.filter((n: { type: string }) => n.type === 'digest');
    expect(digests).toHaveLength(1);
    expect(digests[0].payload.dueToday).toBe(1);
    expect(digests[0].payload.overdue).toBe(2);

    // hour gating: the member (digestHour 23) got nothing at noon
    const memberList = await api(base, fx.member.token, 'GET', '/v1/notifications', {
      workspaceId: fx.ws,
    });
    expect(
      memberList.body.notifications.filter((n: { type: string }) => n.type === 'digest'),
    ).toHaveLength(0);

    // second run the same day -> no duplicate for the outsider
    await runDailyDigest({ sql, db }, now);
    const again = await api(base, fx.outsider.token, 'GET', '/v1/notifications', {
      workspaceId: fx.ws,
    });
    expect(
      again.body.notifications.filter((n: { type: string }) => n.type === 'digest'),
    ).toHaveLength(1);
  });

  it('EMAIL: due reminder emails an email-enabled user but not one with reminders:false', async () => {
    const sent: Array<{ to: string; subject: string }> = [];
    configureEmailService({
      region: 'x',
      fromAddress: 'noreply@x',
      send: async (msg) => {
        sent.push({ to: msg.to, subject: msg.subject });
        return { ok: true };
      },
    });

    try {
      // fx.outsider keeps default email prefs (all on) -> should receive email.
      // fx.lead opts out of reminder emails via prefs.email.reminders=false.
      await sql`
        update users set prefs = jsonb_set(coalesce(prefs, '{}'), '{email}', '{"reminders": false}')
        where id = ${fx.lead.id}
      `;

      const due = new Date(Date.now() - 60_000).toISOString(); // already due
      const enabledTask = await createPersonalTaskViaApi(base, fx.outsider, fx.ws, {
        title: 'email me',
        dueAt: due,
      });
      const optedOutTask = await createPersonalTaskViaApi(base, fx.lead, fx.ws, {
        title: 'do not email me',
        dueAt: due,
      });
      // inapp channel: proves email is NOT gated on the push channel.
      await api(base, fx.outsider.token, 'POST', `/v1/tasks/${enabledTask.id}/reminders`, {
        workspaceId: fx.ws,
        body: { remindAt: due, channel: 'inapp' },
      });
      await api(base, fx.lead.token, 'POST', `/v1/tasks/${optedOutTask.id}/reminders`, {
        workspaceId: fx.ws,
        body: { remindAt: due, channel: 'inapp' },
      });

      await runReminderDispatch({ sql, db });

      expect(sent.some((m) => m.to === fx.outsider.email)).toBe(true);
      expect(sent.some((m) => m.to === fx.lead.email)).toBe(false);
    } finally {
      resetEmailService();
    }
  });
});
