/**
 * Item D — the date-scoped personal views (today / next7 / range) scope PROJECT
 * tasks to the caller's own assignments. Personal-list tasks are unchanged;
 * a teammate's task (or an unassigned task) in a shared project must NOT flood
 * a caller's Today / Next 7 / calendar. `mywork`, `assignee:me`, single-task
 * visibility, and tenant isolation are all unaffected.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

const dayKey = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);
const at9 = (offsetDays: number) => `${dayKey(offsetDays)}T09:00:00.000Z`;

describe.skipIf(!dbUrl)('date views scope project tasks to me (Item D)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  let projectId: string;
  let foreignWs: string;

  // ids under test
  let myPersonalDatedId: string;
  let assignedToMeId: string;
  let assignedToTeammateId: string;
  let unassignedId: string;

  const from = `${dayKey(0)}T00:00:00.000Z`;
  const to = `${dayKey(6)}T23:59:59.000Z`;

  const idsOf = (res: { body: { tasks: { id: string }[] } }) =>
    res.body.tasks.map((t) => t.id);

  const viewIds = async (view: string, token: string, ws: string): Promise<string[]> => {
    const res = await api(base, token, 'GET', `/v1/tasks?view=${view}&tz=UTC`, { workspaceId: ws });
    expect(res.status, view).toBe(200);
    return idsOf(res);
  };

  const rangeIds = async (token: string, ws: string): Promise<string[]> => {
    const res = await api(
      base,
      token,
      'GET',
      `/v1/tasks?view=range&tz=UTC&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      { workspaceId: ws },
    );
    expect(res.status).toBe(200);
    return idsOf(res);
  };

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'dscope');

    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Date Scope Project',
      key: 'DSP',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);

    // The MEMBER is the caller under test. A dated personal task of theirs.
    const personal = await api(base, fx.member.token, 'POST', '/v1/tasks', {
      workspaceId: fx.ws,
      body: { title: 'my personal dated', dueAt: at9(0) },
    });
    expect(personal.status).toBe(201);
    myPersonalDatedId = personal.body.task.id;

    // Project task dated today, assigned to the MEMBER — should appear.
    assignedToMeId = (
      await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
        title: 'assigned to me dated',
        assigneeId: fx.member.id,
        dueAt: at9(0),
      })
    ).id;
    // Project task dated today, assigned to the LEAD (teammate) — must NOT appear.
    assignedToTeammateId = (
      await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
        title: 'assigned to teammate dated',
        assigneeId: fx.lead.id,
        dueAt: at9(0),
      })
    ).id;
    // Project task dated today, UNASSIGNED — must NOT appear.
    unassignedId = (
      await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
        title: 'unassigned dated',
        dueAt: at9(0),
      })
    ).id;

    foreignWs = await createWorkspaceViaApi(base, fx.admin.token, 'Foreign WS');
  });

  afterAll(async () => {
    await server?.close();
  });

  it('today: my personal dated + my assigned project task; excludes teammate/unassigned', async () => {
    const ids = await viewIds('today', fx.member.token, fx.ws);
    expect(ids).toContain(myPersonalDatedId);
    expect(ids).toContain(assignedToMeId);
    expect(ids).not.toContain(assignedToTeammateId);
    expect(ids).not.toContain(unassignedId);
  });

  it('next7: same scoping as today', async () => {
    const ids = await viewIds('next7', fx.member.token, fx.ws);
    expect(ids).toContain(myPersonalDatedId);
    expect(ids).toContain(assignedToMeId);
    expect(ids).not.toContain(assignedToTeammateId);
    expect(ids).not.toContain(unassignedId);
  });

  it('range (calendar): same scoping as today', async () => {
    const ids = await rangeIds(fx.member.token, fx.ws);
    expect(ids).toContain(myPersonalDatedId);
    expect(ids).toContain(assignedToMeId);
    expect(ids).not.toContain(assignedToTeammateId);
    expect(ids).not.toContain(unassignedId);
  });

  it('sidebar today/next7 counts match the scoped views (exclude teammate/unassigned)', async () => {
    const res = await api(base, fx.member.token, 'GET', '/v1/sidebar/counts?tz=UTC', {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    const todayIds = await viewIds('today', fx.member.token, fx.ws);
    const next7Ids = await viewIds('next7', fx.member.token, fx.ws);
    expect(res.body.counts.today).toBe(new Set(todayIds).size);
    expect(res.body.counts.next7).toBe(new Set(next7Ids).size);
  });

  it('mywork is UNCHANGED: my assigned project task in, teammate out', async () => {
    const ids = await viewIds('mywork', fx.member.token, fx.ws);
    expect(ids).toContain(assignedToMeId);
    expect(ids).toContain(myPersonalDatedId);
    expect(ids).not.toContain(assignedToTeammateId);
    expect(ids).not.toContain(unassignedId);
  });

  it('single-task visibility is UNCHANGED: a member may GET a teammate-assigned project task (200)', async () => {
    const direct = await api(base, fx.member.token, 'GET', `/v1/tasks/${assignedToTeammateId}`, {
      workspaceId: fx.ws,
    });
    expect(direct.status).toBe(200);
    expect(direct.body.task.id).toBe(assignedToTeammateId);
    // and the project single-task endpoint too
    const viaProject = await api(
      base,
      fx.member.token,
      'GET',
      `/v1/projects/${projectId}/tasks/${assignedToTeammateId}`,
      { workspaceId: fx.ws },
    );
    expect(viaProject.status).toBe(200);
  });

  it('TENANT ISOLATION: today with a foreign X-Workspace-Id -> 403', async () => {
    const res = await api(base, fx.member.token, 'GET', '/v1/tasks?view=today&tz=UTC', {
      workspaceId: foreignWs,
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });
});
