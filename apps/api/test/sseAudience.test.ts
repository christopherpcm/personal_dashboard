/**
 * Red-team finding RT-4: SSE events fan out per WORKSPACE, so every member
 * received the id and timing of another member's PRIVATE personal task, list,
 * tag or notification. Payloads are ids-only and the entity itself stays
 * unreadable, but "user X created something at 14:03, id abc" is a real
 * metadata leak between colleagues.
 *
 * Owner-scoped events now carry `audienceUserId` and the stream drops
 * non-matching frames — for live delivery AND ring-buffer replay.
 *
 * The other half of this test matters just as much: genuinely SHARED events
 * (project, sprint, board task) must still broadcast, or realtime collaboration
 * silently breaks.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SSE_HEARTBEAT_MS } from '@flowtick/shared';
import type { RunningServer } from '../src/server';
import { api, issueTicket, SseTestClient, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('SSE audience scoping (red-team RT-4)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;

  beforeAll(async () => {
    server = await startTestServer(dbUrl, {
      // long-lived stream, frequent heartbeat is irrelevant here
      sse: { heartbeatMs: SSE_HEARTBEAT_MS, maxStreamMs: 15_000, retryMs: 2000 },
    });
    base = server.url;
    fx = await setupProjectFixture(base, 'sseaud');
  });

  afterAll(async () => {
    await server?.close();
  });

  /** Open a stream as `token` and return the client. */
  async function streamFor(token: string): Promise<SseTestClient> {
    const { ticket } = await issueTicket(base, token, fx.ws);
    return SseTestClient.connect(`${base}/v1/events?ticket=${ticket}`);
  }

  it('does NOT leak another member’s private personal task', async () => {
    const spy = await streamFor(fx.member.token);
    try {
      // admin creates a task in their own personal list
      const created = await api(base, fx.admin.token, 'POST', '/v1/tasks', {
        workspaceId: fx.ws,
        body: { title: 'Admin private task' },
      });
      expect(created.status).toBe(201);
      const taskId = created.body.task.id as string;

      // give the stream a moment, then assert the spy never saw it
      await new Promise((r) => setTimeout(r, 600));
      const leaked = spy.frames.some((f) => f.data?.includes(taskId));
      expect(leaked).toBe(false);
    } finally {
      spy.close();
    }
  });

  it('DOES deliver the owner their own personal-task event', async () => {
    const own = await streamFor(fx.admin.token);
    try {
      const created = await api(base, fx.admin.token, 'POST', '/v1/tasks', {
        workspaceId: fx.ws,
        body: { title: 'Admin sees this' },
      });
      const taskId = created.body.task.id as string;
      const frame = await own.waitFor((f) => f.data?.includes(taskId) ?? false, 6000);
      expect(frame.event).toBe('task.created');
    } finally {
      own.close();
    }
  });

  it('does NOT leak another member’s private list', async () => {
    const spy = await streamFor(fx.member.token);
    try {
      const created = await api(base, fx.admin.token, 'POST', '/v1/lists', {
        workspaceId: fx.ws,
        body: { name: 'Admin private list' },
      });
      const listId = created.body.list.id as string;
      await new Promise((r) => setTimeout(r, 600));
      expect(spy.frames.some((f) => f.data?.includes(listId))).toBe(false);
    } finally {
      spy.close();
    }
  });

  it('STILL broadcasts shared project events to every member', async () => {
    // The regression that would matter most: over-scoping breaks collaboration.
    const watcher = await streamFor(fx.member.token);
    try {
      const project = await createProjectViaApi(base, fx.lead, fx.ws, {
        name: 'Shared visibility project',
        key: 'SHARED',
      });
      const frame = await watcher.waitFor((f) => f.data?.includes(project.id) ?? false, 6000);
      expect(frame.event).toBe('project.created');
    } finally {
      watcher.close();
    }
  });

  it('STILL broadcasts project TASK events to project members', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Board events project',
      key: 'BOARDEV',
    });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);

    const watcher = await streamFor(fx.member.token);
    try {
      const created = await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/tasks`, {
        workspaceId: fx.ws,
        body: { title: 'Team task' },
      });
      expect(created.status).toBe(201);
      const taskId = created.body.task.id as string;
      const frame = await watcher.waitFor((f) => f.data?.includes(taskId) ?? false, 6000);
      expect(frame.event).toMatch(/^task\./);
    } finally {
      watcher.close();
    }
  });

  it('does NOT leak that someone else was mentioned', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Mention privacy project',
      key: 'MENTP',
    });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);
    const task = await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/tasks`, {
      workspaceId: fx.ws,
      body: { title: 'Mention target' },
    });
    const taskId = task.body.task.id as string;

    // `outsider` is in the workspace but not this project — they must not learn
    // that `member` got mentioned.
    const spy = await streamFor(fx.outsider.token);
    try {
      await api(base, fx.lead.token, 'POST', `/v1/tasks/${taskId}/comments`, {
        workspaceId: fx.ws,
        body: { bodyMd: `hey @${fx.member.email} take a look` },
      });
      await new Promise((r) => setTimeout(r, 600));
      const sawNotification = spy.frames.some((f) => f.event === 'notification.created');
      expect(sawNotification).toBe(false);
    } finally {
      spy.close();
    }
  });
});
