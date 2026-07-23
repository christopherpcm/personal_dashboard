/**
 * Notifications read API (plan.md §6.5/§11): list + enrichment + unread
 * filter/count, mark-read / read-all, personal scoping (another user's
 * notification is indistinguishable from absent) and tenant isolation.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('notifications read API (integration)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  let projectId: string;
  let taskId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'ntf');
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Notify project',
      key: 'NTF',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'notify me task',
    });
    taskId = task.id;

    // three notification rows for member: being added to the project (from
    // addMemberViaApi above), one mention + one assignment.
    await api(base, fx.lead.token, 'POST', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
      body: { bodyMd: 'ping @ntf member please look' },
    });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/tasks/${taskId}/assign`, {
      workspaceId: fx.ws,
      body: { assigneeId: fx.member.id },
    });
  });

  afterAll(async () => {
    await server?.close();
  });

  it('lists own notifications newest-first, enriched with the actor', async () => {
    const res = await api(base, fx.member.token, 'GET', '/v1/notifications', {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(3);
    expect(res.body.notifications).toHaveLength(3);

    const types = res.body.notifications.map((n: { type: string }) => n.type).sort();
    expect(types).toEqual(['mention', 'project.added', 'task.assigned']);

    for (const n of res.body.notifications) {
      expect(n.actor).not.toBeNull();
      expect(n.actor.id).toBe(fx.lead.id);
      expect(n.actor.email).toBe(fx.lead.email);
      // task notifications carry taskId; the project.added row carries projectId
      if (n.type === 'project.added') {
        expect(n.payload.projectId).toBe(projectId);
      } else {
        expect(n.payload.taskId).toBe(taskId);
      }
      expect(n.readAt).toBeNull();
      expect(typeof n.createdAt).toBe('string');
    }

    // newest first
    const times = res.body.notifications.map((n: { createdAt: string }) =>
      new Date(n.createdAt).getTime(),
    );
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('unread=1 filters to unread; mark-read removes it from the unread list', async () => {
    const before = await api(base, fx.member.token, 'GET', '/v1/notifications?unread=1', {
      workspaceId: fx.ws,
    });
    expect(before.body.notifications).toHaveLength(3);
    const target = before.body.notifications[0];

    const read = await api(
      base,
      fx.member.token,
      'POST',
      `/v1/notifications/${target.id}/read`,
      { workspaceId: fx.ws },
    );
    expect(read.status).toBe(200);
    expect(read.body.notification.readAt).not.toBeNull();

    // idempotent: readAt does not move on re-read
    const again = await api(
      base,
      fx.member.token,
      'POST',
      `/v1/notifications/${target.id}/read`,
      { workspaceId: fx.ws },
    );
    expect(again.status).toBe(200);
    expect(again.body.notification.readAt).toBe(read.body.notification.readAt);

    const after = await api(base, fx.member.token, 'GET', '/v1/notifications?unread=1', {
      workspaceId: fx.ws,
    });
    expect(after.body.notifications).toHaveLength(2);
    expect(after.body.unreadCount).toBe(2);
  });

  it('read-all clears the remaining unread rows', async () => {
    const res = await api(base, fx.member.token, 'POST', '/v1/notifications/read-all', {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(2);

    const after = await api(base, fx.member.token, 'GET', '/v1/notifications', {
      workspaceId: fx.ws,
    });
    expect(after.body.unreadCount).toBe(0);

    // second read-all is a no-op
    const again = await api(base, fx.member.token, 'POST', '/v1/notifications/read-all', {
      workspaceId: fx.ws,
    });
    expect(again.body.updated).toBe(0);
  });

  it("PERSONAL SCOPING: another user cannot list or read the member's notifications", async () => {
    // the lead sees only their own rows (none here)
    const list = await api(base, fx.lead.token, 'GET', '/v1/notifications', {
      workspaceId: fx.ws,
    });
    expect(list.status).toBe(200);
    expect(
      list.body.notifications.filter((n: { payload: { taskId?: string } }) => n.payload.taskId === taskId),
    ).toHaveLength(0);

    // marking someone else's notification -> 404
    const memberRows = await api(base, fx.member.token, 'GET', '/v1/notifications', {
      workspaceId: fx.ws,
    });
    const foreignId = memberRows.body.notifications[0].id as string;
    const denied = await api(base, fx.lead.token, 'POST', `/v1/notifications/${foreignId}/read`, {
      workspaceId: fx.ws,
    });
    expect(denied.status).toBe(404);
  });

  it('TENANT ISOLATION: no access with a foreign workspace header; other workspaces see nothing', async () => {
    const strangerToken = await devLogin(base, 'ntf-stranger@flowtick.dev', 'Ntf Stranger');
    const wsY = await createWorkspaceViaApi(base, strangerToken, 'ntf other ws');

    const gate = await api(base, strangerToken, 'GET', '/v1/notifications', {
      workspaceId: fx.ws,
    });
    expect(gate.status).toBe(403);

    const own = await api(base, strangerToken, 'GET', '/v1/notifications', { workspaceId: wsY });
    expect(own.status).toBe(200);
    expect(own.body.notifications).toHaveLength(0);

    // malformed id -> 404 (indistinguishable from absent)
    const malformed = await api(base, strangerToken, 'POST', '/v1/notifications/nope/read', {
      workspaceId: wsY,
    });
    expect(malformed.status).toBe(404);
  });
});
