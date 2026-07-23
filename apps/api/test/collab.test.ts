/**
 * Comments + @mentions + activity feed + timeline/dependencies
 * (plan.md §7.4/§7.5). Includes comment-visibility isolation:
 * project tasks -> project members; personal tasks -> owner only.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createSql } from '@flowtick/db';
import type { Sql } from '@flowtick/db';
import type { RunningServer } from '../src/server';
import { configureEmailService, resetEmailService } from '../src/notify/emailService';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('comments, mentions, activity, timeline (integration)', () => {
  let server: RunningServer;
  let base: string;
  let sql: Sql;
  let fx: ProjectFixture;
  let projectId: string;
  let taskId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl);
    fx = await setupProjectFixture(base, 'colx');
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Collab project',
      key: 'COL',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'discussion task',
    });
    taskId = task.id;
  });

  afterAll(async () => {
    await server?.close();
    await sql?.end({ timeout: 5 });
  });

  it('project members can comment; outsiders get 404; comments list in order', async () => {
    const first = await api(base, fx.member.token, 'POST', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
      body: { bodyMd: 'first comment' },
    });
    expect(first.status).toBe(201);

    const second = await api(base, fx.lead.token, 'POST', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
      body: { bodyMd: 'second comment' },
    });
    expect(second.status).toBe(201);

    const denied = await api(base, fx.outsider.token, 'POST', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
      body: { bodyMd: 'sneaky' },
    });
    expect(denied.status).toBe(404); // cannot see the task at all

    const deniedList = await api(base, fx.outsider.token, 'GET', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
    });
    expect(deniedList.status).toBe(404);

    const list = await api(base, fx.member.token, 'GET', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
    });
    expect(list.status).toBe(200);
    expect(list.body.comments.map((c: { bodyMd: string }) => c.bodyMd)).toEqual([
      'first comment',
      'second comment',
    ]);
    expect(list.body.comments[0].authorEmail).toBe(fx.member.email);
  });

  it('MENTION -> notification row for mentioned project member (by name and by email)', async () => {
    const byName = await api(base, fx.lead.token, 'POST', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
      body: { bodyMd: `Please review, @colx member — thanks!` },
    });
    expect(byName.status).toBe(201);

    let rows = await sql`
      select user_id, payload from notifications
      where workspace_id = ${fx.ws} and type = 'mention' and user_id = ${fx.member.id}
    `;
    expect(rows.length).toBe(1);
    expect(rows[0]?.payload?.taskId).toBe(taskId);
    expect(rows[0]?.payload?.byUserId).toBe(fx.lead.id);

    const byEmail = await api(base, fx.member.token, 'POST', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
      body: { bodyMd: `@${fx.lead.email} can you check?` },
    });
    expect(byEmail.status).toBe(201);
    rows = await sql`
      select user_id from notifications
      where workspace_id = ${fx.ws} and type = 'mention' and user_id = ${fx.lead.id}
    `;
    expect(rows.length).toBe(1);
  });

  it('mentions do NOT notify the author, non-members, or unknown names', async () => {
    const res = await api(base, fx.lead.token, 'POST', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
      body: {
        bodyMd: `self-ping @colx lead, outsider @colx outsider, and @nobody@nowhere.dev`,
      },
    });
    expect(res.status).toBe(201);

    const selfRows = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and type = 'mention' and user_id = ${fx.lead.id}
    `;
    expect(selfRows.length).toBe(1); // unchanged from the previous test

    const outsiderRows = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and type = 'mention' and user_id = ${fx.outsider.id}
    `;
    expect(outsiderRows.length).toBe(0); // not a project member -> cannot see the task
  });

  it('EMAIL: mentioning a project member emails them; author + non-member get nothing', async () => {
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
      // lead (author) mentions the member (a project member, not the author),
      // plus themselves and the outsider (non-member) -> only member is emailed.
      const res = await api(base, fx.lead.token, 'POST', `/v1/tasks/${taskId}/comments`, {
        workspaceId: fx.ws,
        body: {
          bodyMd: `@colx member please review — cc @colx lead and @colx outsider`,
        },
      });
      expect(res.status).toBe(201);

      expect(sent.filter((m) => m.to === fx.member.email)).toHaveLength(1);
      expect(sent.filter((m) => m.to === fx.lead.email)).toHaveLength(0);
      expect(sent.filter((m) => m.to === fx.outsider.email)).toHaveLength(0);
    } finally {
      resetEmailService();
    }
  });

  it('personal-task comments are owner-only (personal privacy isolation)', async () => {
    // create a personal task directly (the /v1/tasks CRUD belongs to another wave)
    const inbox = await sql`
      select id from lists
      where workspace_id = ${fx.ws} and owner_user_id = ${fx.member.id} and is_inbox = true
    `;
    expect(inbox.length).toBe(1);
    const personalTaskId = randomUUID();
    await sql`
      insert into tasks (id, workspace_id, list_id, title, created_by)
      values (${personalTaskId}, ${fx.ws}, ${inbox[0]?.id}, 'private thing', ${fx.member.id})
    `;

    const ownerComment = await api(
      base,
      fx.member.token,
      'POST',
      `/v1/tasks/${personalTaskId}/comments`,
      { workspaceId: fx.ws, body: { bodyMd: 'note to self' } },
    );
    expect(ownerComment.status).toBe(201);
    const ownerList = await api(
      base,
      fx.member.token,
      'GET',
      `/v1/tasks/${personalTaskId}/comments`,
      { workspaceId: fx.ws },
    );
    expect(ownerList.status).toBe(200);
    expect(ownerList.body.comments).toHaveLength(1);

    // another member of the SAME workspace: indistinguishable from absent
    const spy = await api(base, fx.lead.token, 'GET', `/v1/tasks/${personalTaskId}/comments`, {
      workspaceId: fx.ws,
    });
    expect(spy.status).toBe(404);

    // even the global admin cannot see personal tasks
    const adminSpy = await api(
      base,
      fx.admin.token,
      'GET',
      `/v1/tasks/${personalTaskId}/comments`,
      { workspaceId: fx.ws },
    );
    expect(adminSpy.status).toBe(404);

    // mentioning someone on a personal task must NOT leak a notification
    await api(base, fx.member.token, 'POST', `/v1/tasks/${personalTaskId}/comments`, {
      workspaceId: fx.ws,
      body: { bodyMd: `fyi @colx lead` },
    });
    const leaked = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and type = 'mention' and user_id = ${fx.lead.id}
        and payload->>'taskId' = ${personalTaskId}
    `;
    expect(leaked.length).toBe(0);
  });

  it('TENANT ISOLATION: comments unreachable across workspaces', async () => {
    const strangerToken = await devLogin(base, 'colx-stranger@flowtick.dev', 'Colx Stranger');
    const wsY = await createWorkspaceViaApi(base, strangerToken, 'colx other ws');

    // stranger presenting workspace X header -> 403 at the gate
    const gate = await api(base, strangerToken, 'GET', `/v1/tasks/${taskId}/comments`, {
      workspaceId: fx.ws,
    });
    expect(gate.status).toBe(403);

    // stranger with their OWN workspace header -> 404 (task not in Y)
    const cross = await api(base, strangerToken, 'GET', `/v1/tasks/${taskId}/comments`, {
      workspaceId: wsY,
    });
    expect(cross.status).toBe(404);
  });

  it('activity feed: project-scoped, viewer-gated, newest first', async () => {
    const feed = await api(base, fx.member.token, 'GET', `/v1/projects/${projectId}/activity`, {
      workspaceId: fx.ws,
    });
    expect(feed.status).toBe(200);
    const actions = feed.body.activity.map((e: { action: string }) => e.action);
    expect(actions).toContain('project.created');
    expect(actions).toContain('task.created');
    expect(actions).toContain('comment.created');
    // newest first
    const times = feed.body.activity.map((e: { createdAt: string }) =>
      new Date(e.createdAt).getTime(),
    );
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    const denied = await api(base, fx.outsider.token, 'GET', `/v1/projects/${projectId}/activity`, {
      workspaceId: fx.ws,
    });
    expect(denied.status).toBe(404);

    // limit works
    const limited = await api(
      base,
      fx.member.token,
      'GET',
      `/v1/projects/${projectId}/activity?limit=2`,
      { workspaceId: fx.ws },
    );
    expect(limited.body.activity).toHaveLength(2);
  });

  it('timeline returns tasks with dates + dependency rows; dependency CRUD validates', async () => {
    const a = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'design',
      startAt: '2026-07-07T09:00:00Z',
      dueAt: '2026-07-09T17:00:00Z',
    });
    const b = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'build',
      startAt: '2026-07-10T09:00:00Z',
      dueAt: '2026-07-14T17:00:00Z',
    });

    // self-dependency -> 400
    const self = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/dependencies`, {
      workspaceId: fx.ws,
      body: { predecessorTaskId: a.id, successorTaskId: a.id },
    });
    expect(self.status).toBe(400);

    // member (project member) may add dependencies
    const add = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/dependencies`, {
      workspaceId: fx.ws,
      body: { predecessorTaskId: a.id, successorTaskId: b.id },
    });
    expect(add.status).toBe(201);

    // duplicate is idempotent (200), reverse is a conflict (409)
    const dup = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/dependencies`, {
      workspaceId: fx.ws,
      body: { predecessorTaskId: a.id, successorTaskId: b.id },
    });
    expect(dup.status).toBe(200);
    const reverse = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/dependencies`, {
      workspaceId: fx.ws,
      body: { predecessorTaskId: b.id, successorTaskId: a.id },
    });
    expect(reverse.status).toBe(409);

    // outsiders cannot see the timeline
    const denied = await api(base, fx.outsider.token, 'GET', `/v1/projects/${projectId}/timeline`, {
      workspaceId: fx.ws,
    });
    expect(denied.status).toBe(404);

    const timeline = await api(base, fx.member.token, 'GET', `/v1/projects/${projectId}/timeline`, {
      workspaceId: fx.ws,
    });
    expect(timeline.status).toBe(200);
    const taskA = timeline.body.tasks.find((t: { id: string }) => t.id === a.id);
    expect(taskA.startAt).toBeDefined();
    expect(taskA.dueAt).toBeDefined();
    expect(timeline.body.dependencies).toContainEqual({
      predecessorTaskId: a.id,
      successorTaskId: b.id,
    });

    // a task from ANOTHER project cannot participate
    const other = await createProjectViaApi(base, fx.lead, fx.ws, { name: 'Other', key: 'OTR' });
    const foreign = await createProjectTaskViaApi(base, fx.lead, fx.ws, other.id, {
      title: 'foreign',
    });
    const crossProject = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/dependencies`,
      { workspaceId: fx.ws, body: { predecessorTaskId: a.id, successorTaskId: foreign.id } },
    );
    expect(crossProject.status).toBe(404);

    // delete removes the connector; second delete -> 404
    const del = await api(
      base,
      fx.member.token,
      'DELETE',
      `/v1/projects/${projectId}/dependencies/${a.id}/${b.id}`,
      { workspaceId: fx.ws },
    );
    expect(del.status).toBe(204);
    const delAgain = await api(
      base,
      fx.member.token,
      'DELETE',
      `/v1/projects/${projectId}/dependencies/${a.id}/${b.id}`,
      { workspaceId: fx.ws },
    );
    expect(delAgain.status).toBe(404);

    const after = await api(base, fx.member.token, 'GET', `/v1/projects/${projectId}/timeline`, {
      workspaceId: fx.ws,
    });
    expect(after.body.dependencies).toHaveLength(0);
  });

  it('timeline?sprint= filters to that sprint', async () => {
    const sprintRes = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints`, {
      workspaceId: fx.ws,
      body: { name: 'Timeline S' },
    });
    const sprintId = sprintRes.body.sprint.id as string;
    const inSprint = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'sprint scoped',
      sprintId,
    });
    const res = await api(
      base,
      fx.member.token,
      'GET',
      `/v1/projects/${projectId}/timeline?sprint=${sprintId}`,
      { workspaceId: fx.ws },
    );
    expect(res.status).toBe(200);
    expect(res.body.tasks.map((t: { id: string }) => t.id)).toEqual([inSprint.id]);
  });
});
