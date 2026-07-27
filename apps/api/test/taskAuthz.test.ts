/**
 * Regression suite for the 2026-07-28 security audit (docs/security-audit-2026-07-28.md).
 *
 * Findings H-1 and H-2: the /v1/tasks/* surface reaches the SAME rows as
 * /v1/projects/:id/tasks/:taskId, but historically gated writes on VISIBILITY
 * only. A plain project member — neither assignee, nor creator, nor lead —
 * could edit, complete, delete, reorder, and (worst) bulk-MOVE any teammate's
 * project task into their own personal list, which sets project_id = NULL and
 * makes the row invisible to the whole project.
 *
 * The guard now lives in taskRepo (mustGetWritable / assertWritable /
 * assertPersonalHomeChangeAllowed) so no route can skip it. These tests pin
 * that behaviour from the outside, through HTTP.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('task authorization (audit H-1 / H-2)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  let projectId: string;
  /** Owned by `lead`, assigned to nobody — `member` is a bystander to it. */
  let othersTask: string;
  /** `member`'s own personal list, the destination for theft attempts. */
  let memberListId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'taskauthz');

    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Authz project',
      key: 'AUTHZ',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);

    const created = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: "Lead's task",
    });
    othersTask = created.id;

    const list = await api(base, fx.member.token, 'POST', '/v1/lists', {
      workspaceId: fx.ws,
      body: { name: 'Member private list' },
    });
    expect(list.status).toBe(201);
    memberListId = list.body.list.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  // --- H-1: writes require task.editInProject, not mere visibility ----------

  it('lets a bystander member SEE the task (visibility is unchanged)', async () => {
    const res = await api(base, fx.member.token, 'GET', `/v1/tasks/${othersTask}`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    expect(res.body.task.title).toBe("Lead's task");
  });

  it('403s a bystander member on PATCH /v1/tasks/:id', async () => {
    const res = await api(base, fx.member.token, 'PATCH', `/v1/tasks/${othersTask}`, {
      workspaceId: fx.ws,
      body: { title: 'Hijacked' },
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');

    const after = await api(base, fx.lead.token, 'GET', `/v1/tasks/${othersTask}`, {
      workspaceId: fx.ws,
    });
    expect(after.body.task.title).toBe("Lead's task");
  });

  it('403s a bystander member on DELETE /v1/tasks/:id', async () => {
    const res = await api(base, fx.member.token, 'DELETE', `/v1/tasks/${othersTask}`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(403);

    const after = await api(base, fx.lead.token, 'GET', `/v1/tasks/${othersTask}`, {
      workspaceId: fx.ws,
    });
    expect(after.status).toBe(200);
    expect(after.body.task.deletedAt).toBeNull();
  });

  it.each(['complete', 'wontdo', 'restart'])(
    '403s a bystander member on POST /v1/tasks/:id/%s',
    async (action) => {
      const res = await api(base, fx.member.token, 'POST', `/v1/tasks/${othersTask}/${action}`, {
        workspaceId: fx.ws,
      });
      expect(res.status).toBe(403);
    },
  );

  it('403s a bystander member on POST /v1/tasks/:id/reorder', async () => {
    const sibling = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'Sibling',
    });
    const res = await api(base, fx.member.token, 'POST', `/v1/tasks/${othersTask}/reorder`, {
      workspaceId: fx.ws,
      body: { afterId: sibling.id },
    });
    expect(res.status).toBe(403);
  });

  // --- the permitted paths must still work ---------------------------------

  it('allows the project LEAD to edit the task', async () => {
    const res = await api(base, fx.lead.token, 'PATCH', `/v1/tasks/${othersTask}`, {
      workspaceId: fx.ws,
      body: { priority: 'high' },
    });
    expect(res.status).toBe(200);
    expect(res.body.task.priority).toBe('high');
  });

  it('allows the ASSIGNEE to edit a task they did not create', async () => {
    const assigned = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'Assigned to member',
      assigneeId: fx.member.id,
    });
    const res = await api(base, fx.member.token, 'PATCH', `/v1/tasks/${assigned.id}`, {
      workspaceId: fx.ws,
      body: { title: 'Working on it' },
    });
    expect(res.status).toBe(200);
    expect(res.body.task.title).toBe('Working on it');
  });

  it('allows the CREATOR to edit their own project task', async () => {
    const mine = await createProjectTaskViaApi(base, fx.member, fx.ws, projectId, {
      title: 'Member-created',
    });
    const res = await api(base, fx.member.token, 'PATCH', `/v1/tasks/${mine.id}`, {
      workspaceId: fx.ws,
      body: { priority: 'low' },
    });
    expect(res.status).toBe(200);
  });

  it('leaves personal-list tasks fully editable by their owner', async () => {
    const created = await api(base, fx.member.token, 'POST', '/v1/tasks', {
      workspaceId: fx.ws,
      body: { title: 'My own task', listId: memberListId },
    });
    expect(created.status).toBe(201);
    const patched = await api(base, fx.member.token, 'PATCH', `/v1/tasks/${created.body.task.id}`, {
      workspaceId: fx.ws,
      body: { title: 'Renamed freely' },
    });
    expect(patched.status).toBe(200);
  });

  // --- H-2: a project task can never be re-homed into a personal list ------

  it('403s moving a project task into a personal list via PATCH listId', async () => {
    const own = await createProjectTaskViaApi(base, fx.member, fx.ws, projectId, {
      title: 'Member-created, still the project’s',
    });
    // The caller is the CREATOR here, so task.editInProject passes — the home
    // change must still be refused, or "edit my own task" becomes task theft.
    const res = await api(base, fx.member.token, 'PATCH', `/v1/tasks/${own.id}`, {
      workspaceId: fx.ws,
      body: { listId: memberListId },
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');

    const after = await api(base, fx.lead.token, 'GET', `/v1/tasks/${own.id}`, {
      workspaceId: fx.ws,
    });
    expect(after.status).toBe(200);
    expect(after.body.task.projectId).toBe(projectId);
    expect(after.body.task.listId).toBeNull();
  });

  it('403s the bulk-move theft vector and mutates nothing', async () => {
    const a = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, { title: 'Bulk A' });
    const b = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, { title: 'Bulk B' });

    const res = await api(base, fx.member.token, 'POST', '/v1/tasks/batch', {
      workspaceId: fx.ws,
      body: { op: 'move', ids: [a.id, b.id], listId: memberListId },
    });
    expect(res.status).toBe(403);

    for (const id of [a.id, b.id]) {
      const after = await api(base, fx.lead.token, 'GET', `/v1/tasks/${id}`, {
        workspaceId: fx.ws,
      });
      expect(after.body.task.projectId).toBe(projectId);
    }
  });

  it('even a global_admin cannot bulk-move project tasks into their own list', async () => {
    const t = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'Admin bulk target',
    });
    const adminList = await api(base, fx.admin.token, 'POST', '/v1/lists', {
      workspaceId: fx.ws,
      body: { name: 'Admin list' },
    });
    const res = await api(base, fx.admin.token, 'POST', '/v1/tasks/batch', {
      workspaceId: fx.ws,
      body: { op: 'move', ids: [t.id], listId: adminList.body.list.id },
    });
    expect(res.status).toBe(403);
  });

  it('skips unwritable rows in a bulk EDIT instead of applying them', async () => {
    const theirs = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'Not yours',
    });
    const mine = await createProjectTaskViaApi(base, fx.member, fx.ws, projectId, {
      title: 'Yours',
    });

    const res = await api(base, fx.member.token, 'POST', '/v1/tasks/batch', {
      workspaceId: fx.ws,
      body: { op: 'edit', ids: [theirs.id, mine.id], patch: { priority: 'high' } },
    });
    expect(res.status).toBe(200);
    // returned ids reflect ONLY what actually changed
    expect(res.body.ids).toEqual([mine.id]);

    const untouched = await api(base, fx.lead.token, 'GET', `/v1/tasks/${theirs.id}`, {
      workspaceId: fx.ws,
    });
    expect(untouched.body.task.priority).not.toBe('high');
  });

  // --- the outsider (workspace member, not a project member) stays blind ----

  it('404s an outsider on a project task (visibility unchanged)', async () => {
    const res = await api(base, fx.outsider.token, 'GET', `/v1/tasks/${othersTask}`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(404);
  });
});
