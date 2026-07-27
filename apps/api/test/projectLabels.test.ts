/**
 * Project labels: shared, project-scoped "epics" (one per task, nullable).
 *
 * Covers the permission split — managing the label SET is
 * `project.labels.manage` (lead | global_admin), while ASSIGNING an existing
 * label to a task is an ordinary task edit — plus the same-project invariant
 * and the "delete a label never deletes tasks" guarantee.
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

describe.skipIf(!dbUrl)('project labels (integration)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  /** Project led by `lead`; member + admin can see it. */
  let projectId: string;
  /** Second project, led by the global admin — `lead` is a NON-lead member. */
  let otherProjectId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'plabels');

    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Labelled',
      key: 'LBL',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);

    // Led by the global_admin: `lead` is a project_admin member but NOT lead.
    const other = await createProjectViaApi(base, fx.admin, fx.ws, {
      name: 'Other',
      key: 'OTH',
    });
    otherProjectId = other.id;
    await addMemberViaApi(base, fx.admin, fx.ws, otherProjectId, fx.lead.id);
  });

  afterAll(async () => {
    await server?.close();
  });

  const createLabel = (actor: ProjectFixture['lead'], pid: string, body: Record<string, unknown>) =>
    api(base, actor.token, 'POST', `/v1/projects/${pid}/labels`, {
      workspaceId: fx.ws,
      body,
    });

  it('manage role matrix: member 403, non-lead project_admin 403, lead 201, global_admin 201', async () => {
    const byMember = await createLabel(fx.member, projectId, { name: 'Nope' });
    expect(byMember.status).toBe(403);
    expect(byMember.body.error.code).toBe('forbidden');

    // `lead` is a project_admin, but leads the OTHER project, not this one.
    const byNonLeadAdmin = await createLabel(fx.lead, otherProjectId, { name: 'Nope too' });
    expect(byNonLeadAdmin.status).toBe(403);
    expect(byNonLeadAdmin.body.error.code).toBe('forbidden');

    const byLead = await createLabel(fx.lead, projectId, { name: 'PRODUCT', color: '#ff0000' });
    expect(byLead.status).toBe(201);
    expect(byLead.body.label.name).toBe('PRODUCT');
    expect(byLead.body.label.projectId).toBe(projectId);

    const byGlobalAdmin = await createLabel(fx.admin, projectId, { name: 'LOGISTICS' });
    expect(byGlobalAdmin.status).toBe(201);
  });

  it('any project viewer can list labels; the project payload carries them', async () => {
    const listed = await api(base, fx.member.token, 'GET', `/v1/projects/${projectId}/labels`, {
      workspaceId: fx.ws,
    });
    expect(listed.status).toBe(200);
    expect(listed.body.labels.map((l: { name: string }) => l.name)).toEqual(
      expect.arrayContaining(['PRODUCT', 'LOGISTICS']),
    );

    const project = await api(base, fx.member.token, 'GET', `/v1/projects/${projectId}`, {
      workspaceId: fx.ws,
    });
    expect(project.status).toBe(200);
    expect(project.body.labels.length).toBeGreaterThanOrEqual(2);

    // Outsiders cannot even see the label list (project is 404 to them).
    const outsider = await api(base, fx.outsider.token, 'GET', `/v1/projects/${projectId}/labels`, {
      workspaceId: fx.ws,
    });
    expect(outsider.status).toBe(404);
  });

  it('rename/recolor is lead-only; duplicate names conflict', async () => {
    const created = await createLabel(fx.lead, projectId, { name: 'Renameable' });
    expect(created.status).toBe(201);
    const labelId = created.body.label.id as string;

    const denied = await api(
      base,
      fx.member.token,
      'PATCH',
      `/v1/projects/${projectId}/labels/${labelId}`,
      { workspaceId: fx.ws, body: { name: 'Hacked' } },
    );
    expect(denied.status).toBe(403);

    const renamed = await api(
      base,
      fx.lead.token,
      'PATCH',
      `/v1/projects/${projectId}/labels/${labelId}`,
      { workspaceId: fx.ws, body: { name: 'Renamed', color: '#00ff00' } },
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body.label.name).toBe('Renamed');
    expect(renamed.body.label.color).toBe('#00ff00');

    const dup = await createLabel(fx.lead, projectId, { name: 'Renamed' });
    expect(dup.status).toBe(409);
  });

  it('a label from a DIFFERENT project is 400; a non-existent label is 404', async () => {
    const foreign = await createLabel(fx.admin, otherProjectId, { name: 'FOREIGN' });
    expect(foreign.status).toBe(201);
    const foreignLabelId = foreign.body.label.id as string;

    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'Guarded task',
    });

    const wrongProject = await api(
      base,
      fx.lead.token,
      'PATCH',
      `/v1/projects/${projectId}/tasks/${task.id}`,
      { workspaceId: fx.ws, body: { projectLabelId: foreignLabelId } },
    );
    expect(wrongProject.status).toBe(400);
    expect(wrongProject.body.error.code).toBe('invalid_request');

    const missing = await api(
      base,
      fx.lead.token,
      'PATCH',
      `/v1/projects/${projectId}/tasks/${task.id}`,
      {
        workspaceId: fx.ws,
        body: { projectLabelId: '00000000-0000-4000-8000-000000000000' },
      },
    );
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');

    // Same invariant applies at creation time.
    const created = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/tasks`, {
      workspaceId: fx.ws,
      body: { title: 'Bad label at create', projectLabelId: foreignLabelId },
    });
    expect(created.status).toBe(400);
  });

  it('a task-editor without project.labels.manage CAN still set an existing label', async () => {
    const label = await createLabel(fx.lead, projectId, { name: 'SETTABLE' });
    expect(label.status).toBe(201);
    const labelId = label.body.label.id as string;

    // The member creates the task, so `task.editInProject` passes via isCreator,
    // while `project.labels.manage` is false for them (proved above).
    const task = await createProjectTaskViaApi(base, fx.member, fx.ws, projectId, {
      title: 'Member-owned task',
    });

    const set = await api(
      base,
      fx.member.token,
      'PATCH',
      `/v1/projects/${projectId}/tasks/${task.id}`,
      { workspaceId: fx.ws, body: { projectLabelId: labelId } },
    );
    expect(set.status).toBe(200);
    expect(set.body.task.projectLabelId).toBe(labelId);

    // ...and can clear it again with an explicit null.
    const cleared = await api(
      base,
      fx.member.token,
      'PATCH',
      `/v1/projects/${projectId}/tasks/${task.id}`,
      { workspaceId: fx.ws, body: { projectLabelId: null } },
    );
    expect(cleared.status).toBe(200);
    expect(cleared.body.task.projectLabelId).toBeNull();
  });

  it('deleting a label leaves its tasks alive with projectLabelId = null', async () => {
    const label = await createLabel(fx.lead, projectId, { name: 'DOOMED' });
    expect(label.status).toBe(201);
    const labelId = label.body.label.id as string;

    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'Survives its label',
      projectLabelId: labelId,
    });
    expect(task.id).toBeTruthy();

    const deniedDelete = await api(
      base,
      fx.member.token,
      'DELETE',
      `/v1/projects/${projectId}/labels/${labelId}`,
      { workspaceId: fx.ws },
    );
    expect(deniedDelete.status).toBe(403);

    const removed = await api(
      base,
      fx.lead.token,
      'DELETE',
      `/v1/projects/${projectId}/labels/${labelId}`,
      { workspaceId: fx.ws },
    );
    expect(removed.status).toBe(204);

    const after = await api(
      base,
      fx.lead.token,
      'GET',
      `/v1/projects/${projectId}/tasks/${task.id}`,
      { workspaceId: fx.ws },
    );
    expect(after.status).toBe(200);
    expect(after.body.task.title).toBe('Survives its label');
    expect(after.body.task.projectLabelId).toBeNull();

    // The label itself is gone.
    const gone = await api(
      base,
      fx.lead.token,
      'DELETE',
      `/v1/projects/${projectId}/labels/${labelId}`,
      { workspaceId: fx.ws },
    );
    expect(gone.status).toBe(404);
  });
});
