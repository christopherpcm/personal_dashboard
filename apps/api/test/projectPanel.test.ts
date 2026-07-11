/**
 * Project task-panel parity (Part 1) + /projects overview (Part 2):
 *
 *  - subtasks & checklist on a PROJECT task are gated by task visibility +
 *    `task.editInProject` (assignee | creator | lead | global_admin): an
 *    editor can CRUD; a member who is none of those gets 403; a non-member
 *    404s. Personal-task subtasks/checklist stay owner-only (privacy intact).
 *  - the single-task GET carries the subtasks/checklist arrays.
 *  - durationMinutes is accepted by the project-task PATCH.
 *  - GET /v1/projects/overview: per-project members + active sprint + done/
 *    total counts, with member-visibility and tenant isolation.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createSql } from '@flowtick/db';
import type { Sql } from '@flowtick/db';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  createSprintViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('project task panel + overview (integration)', () => {
  let server: RunningServer;
  let base: string;
  let sql: Sql;
  let fx: ProjectFixture;
  let projectId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl);
    fx = await setupProjectFixture(base, 'pnlx');
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Panel project',
      key: 'PNL',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);
  });

  afterAll(async () => {
    await server?.close();
    await sql?.end({ timeout: 5 });
  });

  it('project editor (creator) can CRUD subtasks + checklist; GET carries them', async () => {
    // member creates the task -> member is the creator -> may edit its children
    const task = await createProjectTaskViaApi(base, fx.member, fx.ws, projectId, {
      title: 'has children',
    });

    const sub = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/subtasks`, {
      workspaceId: fx.ws,
      body: { title: 'step 1' },
    });
    expect(sub.status).toBe(201);
    const subtaskId = sub.body.subtask.id as string;

    const rename = await api(
      base,
      fx.member.token,
      'PATCH',
      `/v1/tasks/${task.id}/subtasks/${subtaskId}`,
      { workspaceId: fx.ws, body: { title: 'step one', isDone: true } },
    );
    expect(rename.status).toBe(200);
    expect(rename.body.subtask.isDone).toBe(true);

    const item = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/checklist`, {
      workspaceId: fx.ws,
      body: { text: 'check A' },
    });
    expect(item.status).toBe(201);
    const itemId = item.body.item.id as string;

    // the project single-task GET now carries both arrays
    const detail = await api(base, fx.member.token, 'GET', `/v1/projects/${projectId}/tasks/${task.id}`, {
      workspaceId: fx.ws,
    });
    expect(detail.status).toBe(200);
    expect(detail.body.task.subtasks.map((s: { title: string }) => s.title)).toEqual(['step one']);
    expect(detail.body.task.checklist.map((c: { text: string }) => c.text)).toEqual(['check A']);

    // delete both
    const delSub = await api(
      base,
      fx.member.token,
      'DELETE',
      `/v1/tasks/${task.id}/subtasks/${subtaskId}`,
      { workspaceId: fx.ws },
    );
    expect(delSub.status).toBe(204);
    const delItem = await api(
      base,
      fx.member.token,
      'DELETE',
      `/v1/tasks/${task.id}/checklist/${itemId}`,
      { workspaceId: fx.ws },
    );
    expect(delItem.status).toBe(204);
  });

  it('project member who is neither assignee/creator/lead gets 403; outsider 404', async () => {
    // lead creates -> member is not assignee/creator/lead
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'lead owned',
    });

    const forbiddenSub = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/subtasks`, {
      workspaceId: fx.ws,
      body: { title: 'nope' },
    });
    expect(forbiddenSub.status).toBe(403);

    const forbiddenCheck = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/checklist`, {
      workspaceId: fx.ws,
      body: { text: 'nope' },
    });
    expect(forbiddenCheck.status).toBe(403);

    // once the lead assigns the member, they may edit the children
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/tasks/${task.id}/assign`, {
      workspaceId: fx.ws,
      body: { assigneeId: fx.member.id },
    });
    const nowAllowed = await api(base, fx.member.token, 'POST', `/v1/tasks/${task.id}/subtasks`, {
      workspaceId: fx.ws,
      body: { title: 'now ok' },
    });
    expect(nowAllowed.status).toBe(201);

    // outsider cannot even see the task -> 404 (indistinguishable from absent)
    const outsider = await api(base, fx.outsider.token, 'POST', `/v1/tasks/${task.id}/subtasks`, {
      workspaceId: fx.ws,
      body: { title: 'smuggled' },
    });
    expect(outsider.status).toBe(404);
  });

  it('personal-task subtasks/checklist stay owner-only (privacy unchanged)', async () => {
    const inbox = await sql`
      select id from lists
      where workspace_id = ${fx.ws} and owner_user_id = ${fx.member.id} and is_inbox = true
    `;
    const personalTaskId = randomUUID();
    await sql`
      insert into tasks (id, workspace_id, list_id, title, created_by)
      values (${personalTaskId}, ${fx.ws}, ${inbox[0]?.id}, 'private thing', ${fx.member.id})
    `;

    // owner can add a subtask
    const owner = await api(base, fx.member.token, 'POST', `/v1/tasks/${personalTaskId}/subtasks`, {
      workspaceId: fx.ws,
      body: { title: 'mine' },
    });
    expect(owner.status).toBe(201);

    // another workspace member (even the lead / global admin) cannot -> 404
    const spy = await api(base, fx.lead.token, 'POST', `/v1/tasks/${personalTaskId}/subtasks`, {
      workspaceId: fx.ws,
      body: { title: 'sneaky' },
    });
    expect(spy.status).toBe(404);
    const adminSpy = await api(base, fx.admin.token, 'POST', `/v1/tasks/${personalTaskId}/checklist`, {
      workspaceId: fx.ws,
      body: { text: 'sneaky' },
    });
    expect(adminSpy.status).toBe(404);
  });

  it('project-task PATCH accepts durationMinutes', async () => {
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'sized',
    });
    const patch = await api(base, fx.lead.token, 'PATCH', `/v1/projects/${projectId}/tasks/${task.id}`, {
      workspaceId: fx.ws,
      body: { durationMinutes: 90 },
    });
    expect(patch.status).toBe(200);
    expect(patch.body.task.durationMinutes).toBe(90);

    const cleared = await api(
      base,
      fx.lead.token,
      'PATCH',
      `/v1/projects/${projectId}/tasks/${task.id}`,
      { workspaceId: fx.ws, body: { durationMinutes: null } },
    );
    expect(cleared.status).toBe(200);
    expect(cleared.body.task.durationMinutes).toBeNull();
  });

  it('GET /projects/overview: members + active sprint + done/total, visibility + isolation', async () => {
    // dedicated project so the counts are deterministic
    const proj = await createProjectViaApi(base, fx.lead, fx.ws, { name: 'Overview', key: 'OVR' });
    await addMemberViaApi(base, fx.lead, fx.ws, proj.id, fx.member.id);
    const sprint = await createSprintViaApi(base, fx.lead, fx.ws, proj.id, { name: 'OVR S1' });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${proj.id}/sprints/${sprint.id}/start`, {
      workspaceId: fx.ws,
    });
    // three tasks in the sprint, one done
    await createProjectTaskViaApi(base, fx.lead, fx.ws, proj.id, { title: 'o1', sprintId: sprint.id });
    await createProjectTaskViaApi(base, fx.lead, fx.ws, proj.id, { title: 'o2', sprintId: sprint.id });
    const done = await createProjectTaskViaApi(base, fx.lead, fx.ws, proj.id, {
      title: 'o3',
      sprintId: sprint.id,
    });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${proj.id}/board/move`, {
      workspaceId: fx.ws,
      body: { taskId: done.id, toStatus: 'done', toSortOrder: 1 },
    });

    const asLead = await api(base, fx.lead.token, 'GET', `/v1/projects/overview`, {
      workspaceId: fx.ws,
    });
    expect(asLead.status).toBe(200);
    const card = asLead.body.projects.find((p: { id: string }) => p.id === proj.id);
    expect(card).toBeDefined();
    expect(card.activeSprint.name).toBe('OVR S1');
    expect(card.totalCount).toBe(3);
    expect(card.doneCount).toBe(1);
    expect(card.members.map((m: { userId: string }) => m.userId).sort()).toEqual(
      [fx.lead.id, fx.member.id].sort(),
    );
    expect(card.members.find((m: { userId: string }) => m.userId === fx.lead.id).isLead).toBe(true);

    // member sees it too (they belong); outsider does NOT (member-visibility)
    const asMember = await api(base, fx.member.token, 'GET', `/v1/projects/overview`, {
      workspaceId: fx.ws,
    });
    expect(asMember.body.projects.some((p: { id: string }) => p.id === proj.id)).toBe(true);

    const asOutsider = await api(base, fx.outsider.token, 'GET', `/v1/projects/overview`, {
      workspaceId: fx.ws,
    });
    expect(asOutsider.body.projects.some((p: { id: string }) => p.id === proj.id)).toBe(false);

    // global admin sees all projects in the workspace
    const asAdmin = await api(base, fx.admin.token, 'GET', `/v1/projects/overview`, {
      workspaceId: fx.ws,
    });
    expect(asAdmin.body.projects.some((p: { id: string }) => p.id === proj.id)).toBe(true);

    // TENANT ISOLATION: a stranger in their own workspace sees none of ours
    const strangerToken = await devLogin(base, 'pnlx-stranger@flowtick.dev', 'Pnlx Stranger');
    const wsY = await createWorkspaceViaApi(base, strangerToken, 'pnlx other ws');
    const cross = await api(base, strangerToken, 'GET', `/v1/projects/overview`, {
      workspaceId: wsY,
    });
    expect(cross.status).toBe(200);
    expect(cross.body.projects.some((p: { id: string }) => p.id === proj.id)).toBe(false);
  });
});
