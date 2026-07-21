/**
 * Project task-panel parity (Part 1) + /projects overview (Part 2):
 *
 *  - project subtasks are ordinary tasks carrying `parentTaskId` (single-level,
 *    same project/workspace as the parent); the projectsDb layer validates the
 *    parent and excludes children from top-level board/backlog rows while
 *    attaching subtaskCount/subtaskDoneCount + a subtasks array.
 *  - durationMinutes is accepted by the project-task PATCH.
 *  - GET /v1/projects/overview: per-project members + active sprint + done/
 *    total counts, with member-visibility and tenant isolation.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDb, createSql, projectsScope } from '@flowtick/db';
import type { Db, ProjectsScope, Sql } from '@flowtick/db';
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
  let db: Db;
  let scope: ProjectsScope;
  let fx: ProjectFixture;
  let projectId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl);
    db = createDb(sql);
    fx = await setupProjectFixture(base, 'pnlx');
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Panel project',
      key: 'PNL',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);
    scope = projectsScope(db, fx.ws);
  });

  /** Append a top-level project task via the repo, resolving its sort order. */
  const makeTask = async (pid: string, values: Record<string, unknown>) =>
    scope.tasks.create(pid, {
      title: 'x',
      sortOrder: await scope.tasks.nextSortOrder(pid),
      createdBy: fx.lead.id,
      ...values,
    } as Parameters<ProjectsScope['tasks']['create']>[1]);

  afterAll(async () => {
    await server?.close();
    await sql?.end({ timeout: 5 });
  });

  it('creates a subtask on a project task via parentTaskId', async () => {
    const parent = await makeTask(projectId, { title: 'P' });
    const child = await makeTask(projectId, { title: 'C', parentTaskId: parent.id });
    expect(child.parentTaskId).toBe(parent.id);
  });

  it('project subtask count + array show on board/backlog row data; children are not top-level rows', async () => {
    const parent = await makeTask(projectId, { title: 'Parent with sub' });
    const child = await makeTask(projectId, { title: 'Sub of parent', parentTaskId: parent.id });

    const rows = await scope.tasks.forProject(projectId, null); // backlog
    const parentRow = rows.find((t) => t.id === parent.id);
    expect(parentRow?.subtaskCount).toBe(1);
    expect(parentRow?.subtaskDoneCount).toBe(0);
    expect(parentRow?.subtasks?.map((s) => s.id)).toEqual([child.id]);
    // the child is NOT surfaced as its own top-level board/backlog row
    expect(rows.some((t) => t.id === child.id)).toBe(false);

    // byId (detail panel) carries the subtasks array too
    const detail = await scope.tasks.byId(projectId, parent.id);
    expect(detail?.subtasks?.map((s) => s.id)).toEqual([child.id]);
  });

  it('rejects invalid parents: missing -> 404, cross-project (same-home) + self -> 400', async () => {
    // missing/deleted parent -> notFound (404)
    await expect(
      makeTask(projectId, { title: 'orphan', parentTaskId: randomUUID() }),
    ).rejects.toMatchObject({ status: 404 });

    // a parent that lives in a DIFFERENT project -> same-home violation (400)
    const other = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Other proj',
      key: 'OTHP',
    });
    const otherParent = await makeTask(other.id, { title: 'lives elsewhere' });
    await expect(
      makeTask(projectId, { title: 'cross home', parentTaskId: otherParent.id }),
    ).rejects.toMatchObject({ status: 400 });

    // a task cannot become its own parent (update guard) -> 400
    const t = await makeTask(projectId, { title: 'self ref' });
    await expect(
      scope.tasks.update(projectId, t.id, { parentTaskId: t.id }),
    ).rejects.toMatchObject({ status: 400 });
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
