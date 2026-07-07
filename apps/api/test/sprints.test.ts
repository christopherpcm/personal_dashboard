/**
 * Sprint CRUD + lifecycle (plan.md §7.3): planned -> active -> completed,
 * ONE active sprint per project, complete-flow task movement.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  createSprintViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('sprints (integration)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  let projectId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'sprx');
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Sprint project',
      key: 'SPR',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);
  });

  afterAll(async () => {
    await server?.close();
  });

  it('sprint.manage matrix: member 403, lead 201, global_admin 201', async () => {
    const byMember = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/sprints`, {
      workspaceId: fx.ws,
      body: { name: 'Nope' },
    });
    expect(byMember.status).toBe(403);

    const byLead = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints`, {
      workspaceId: fx.ws,
      body: { name: 'Lead sprint', goal: 'Ship it', startDate: '2026-07-06', endDate: '2026-07-20' },
    });
    expect(byLead.status).toBe(201);
    expect(byLead.body.sprint.status).toBe('planned');

    const byAdmin = await api(base, fx.admin.token, 'POST', `/v1/projects/${projectId}/sprints`, {
      workspaceId: fx.ws,
      body: { name: 'Admin sprint' },
    });
    expect(byAdmin.status).toBe(201);

    // outsider cannot even list sprints -> 404
    const byOutsider = await api(base, fx.outsider.token, 'GET', `/v1/projects/${projectId}/sprints`, {
      workspaceId: fx.ws,
    });
    expect(byOutsider.status).toBe(404);
  });

  it('rejects endDate before startDate', async () => {
    const res = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints`, {
      workspaceId: fx.ws,
      body: { name: 'Backwards', startDate: '2026-07-20', endDate: '2026-07-06' },
    });
    expect(res.status).toBe(400);
  });

  it('ONE ACTIVE SPRINT per project: second start -> 409 until the first completes', async () => {
    const s1 = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'One S1' });
    const s2 = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'One S2' });

    const start1 = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${s1.id}/start`,
      { workspaceId: fx.ws },
    );
    expect(start1.status).toBe(200);
    expect(start1.body.sprint.status).toBe('active');

    const start2 = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${s2.id}/start`,
      { workspaceId: fx.ws },
    );
    expect(start2.status).toBe(409);
    expect(start2.body.error.code).toBe('conflict');

    // starting an already-active sprint is also a 409 (bad state)
    const restart = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${s1.id}/start`,
      { workspaceId: fx.ws },
    );
    expect(restart.status).toBe(409);

    const complete = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${s1.id}/complete`,
      { workspaceId: fx.ws, body: {} },
    );
    expect(complete.status).toBe(200);
    expect(complete.body.sprint.status).toBe('completed');

    const start2again = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${s2.id}/start`,
      { workspaceId: fx.ws },
    );
    expect(start2again.status).toBe(200);

    // a DIFFERENT project may have its own active sprint concurrently
    const other = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Other',
      key: 'OTH',
    });
    const otherSprint = await createSprintViaApi(base, fx.lead, fx.ws, other.id, { name: 'O S1' });
    const otherStart = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${other.id}/sprints/${otherSprint.id}/start`,
      { workspaceId: fx.ws },
    );
    expect(otherStart.status).toBe(200);

    // cleanup: complete S2 so later tests control the active sprint
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints/${s2.id}/complete`, {
      workspaceId: fx.ws,
      body: {},
    });
  });

  it('complete moves unfinished tasks to the backlog by default; done tasks stay', async () => {
    const sprint = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'Move S' });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints/${sprint.id}/start`, {
      workspaceId: fx.ws,
    });

    const open = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'unfinished work',
      sprintId: sprint.id,
    });
    const done = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'finished work',
      sprintId: sprint.id,
      status: 'done',
    });

    const complete = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${sprint.id}/complete`,
      { workspaceId: fx.ws, body: { moveTo: 'backlog' } },
    );
    expect(complete.status).toBe(200);
    expect(complete.body.movedTaskIds).toContain(open.id);
    expect(complete.body.movedTaskIds).not.toContain(done.id);

    const backlog = await api(base, fx.lead.token, 'GET', `/v1/projects/${projectId}/backlog`, {
      workspaceId: fx.ws,
    });
    const backlogIds = backlog.body.tasks.map((t: { id: string }) => t.id);
    expect(backlogIds).toContain(open.id);
    expect(backlogIds).not.toContain(done.id);
  });

  it('complete can move unfinished tasks into another (non-completed) sprint', async () => {
    const s1 = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'Carry S1' });
    const s2 = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'Carry S2' });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints/${s1.id}/start`, {
      workspaceId: fx.ws,
    });
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'carry me',
      sprintId: s1.id,
    });

    // invalid target: same sprint
    const bad = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${s1.id}/complete`,
      { workspaceId: fx.ws, body: { moveTo: s1.id } },
    );
    expect(bad.status).toBe(400);

    const complete = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${s1.id}/complete`,
      { workspaceId: fx.ws, body: { moveTo: s2.id } },
    );
    expect(complete.status).toBe(200);
    expect(complete.body.movedTaskIds).toContain(task.id);

    const board = await api(
      base,
      fx.lead.token,
      'GET',
      `/v1/projects/${projectId}/board?sprint=${s2.id}`,
      { workspaceId: fx.ws },
    );
    expect(board.status).toBe(200);
    expect(board.body.columns.open.some((t: { id: string }) => t.id === task.id)).toBe(true);

    // completing a completed sprint again -> 409
    const again = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${s1.id}/complete`,
      { workspaceId: fx.ws, body: {} },
    );
    expect(again.status).toBe(409);
  });

  it('active sprints cannot be deleted; deleting a planned sprint moves tasks to backlog', async () => {
    const active = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'Del A' });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints/${active.id}/start`, {
      workspaceId: fx.ws,
    });
    const delActive = await api(
      base,
      fx.lead.token,
      'DELETE',
      `/v1/projects/${projectId}/sprints/${active.id}`,
      { workspaceId: fx.ws },
    );
    expect(delActive.status).toBe(409);
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints/${active.id}/complete`, {
      workspaceId: fx.ws,
      body: {},
    });

    const planned = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'Del P' });
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'orphan me',
      sprintId: planned.id,
    });
    const del = await api(
      base,
      fx.lead.token,
      'DELETE',
      `/v1/projects/${projectId}/sprints/${planned.id}`,
      { workspaceId: fx.ws },
    );
    expect(del.status).toBe(204);

    const backlog = await api(base, fx.lead.token, 'GET', `/v1/projects/${projectId}/backlog`, {
      workspaceId: fx.ws,
    });
    expect(backlog.body.tasks.some((t: { id: string }) => t.id === task.id)).toBe(true);
  });

  it('sprint PATCH edits name/goal/dates; member 403', async () => {
    const sprint = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'Patch S' });
    const denied = await api(
      base,
      fx.member.token,
      'PATCH',
      `/v1/projects/${projectId}/sprints/${sprint.id}`,
      { workspaceId: fx.ws, body: { goal: 'nope' } },
    );
    expect(denied.status).toBe(403);

    const ok = await api(
      base,
      fx.lead.token,
      'PATCH',
      `/v1/projects/${projectId}/sprints/${sprint.id}`,
      { workspaceId: fx.ws, body: { goal: 'Better goal', endDate: '2026-08-01' } },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.sprint.goal).toBe('Better goal');
  });
});
