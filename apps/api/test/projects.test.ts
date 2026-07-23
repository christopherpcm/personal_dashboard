/**
 * /v1/projects role matrix + membership + tenant isolation (plan.md §5, §7.1).
 * Roles under test: member vs project_admin (lead) vs global_admin vs
 * non-project-member ("outsider"), plus a second workspace for isolation.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createSql } from '@flowtick/db';
import type { Sql } from '@flowtick/db';
import type { RunningServer } from '../src/server';
import { configureEmailService, resetEmailService } from '../src/notify/emailService';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('projects (integration)', () => {
  let server: RunningServer;
  let base: string;
  let sql: Sql;
  let fx: ProjectFixture;
  let strangerToken: string; // global_admin of ANOTHER workspace
  let wsY: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl);
    fx = await setupProjectFixture(base, 'projx');
    strangerToken = await devLogin(base, 'projx-stranger@flowtick.dev', 'Stranger');
    wsY = await createWorkspaceViaApi(base, strangerToken, 'projx other workspace');
  });

  afterAll(async () => {
    await server?.close();
  });

  it('project.create role matrix: member 403, project_admin 201, global_admin 201', async () => {
    const denied = await api(base, fx.member.token, 'POST', '/v1/projects', {
      workspaceId: fx.ws,
      body: { name: 'Nope', key: 'NOPE' },
    });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('forbidden');

    const byLead = await api(base, fx.lead.token, 'POST', '/v1/projects', {
      workspaceId: fx.ws,
      body: { name: 'Website', key: 'web' }, // key normalizes to WEB
    });
    expect(byLead.status).toBe(201);
    expect(byLead.body.project.key).toBe('WEB');
    expect(byLead.body.project.leadUserId).toBe(fx.lead.id);

    const byAdmin = await api(base, fx.admin.token, 'POST', '/v1/projects', {
      workspaceId: fx.ws,
      body: { name: 'Ops', key: 'OPS' },
    });
    expect(byAdmin.status).toBe(201);
  });

  it('project key is unique per workspace; reusable across workspaces', async () => {
    const dup = await api(base, fx.lead.token, 'POST', '/v1/projects', {
      workspaceId: fx.ws,
      body: { name: 'Website 2', key: 'WEB' },
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('conflict');

    const otherWs = await api(base, strangerToken, 'POST', '/v1/projects', {
      workspaceId: wsY,
      body: { name: 'Website Y', key: 'WEB' },
    });
    expect(otherWs.status).toBe(201);
  });

  it('key validation: bad keys are 400', async () => {
    for (const key of ['W', '1WEB', 'WAY TOO LONG KEY']) {
      const res = await api(base, fx.lead.token, 'POST', '/v1/projects', {
        workspaceId: fx.ws,
        body: { name: 'Bad', key },
      });
      expect(res.status, key).toBe(400);
    }
  });

  it('visibility: members see their projects; outsiders see none; global_admin sees all', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Visible',
      key: 'VIS',
    });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);

    const memberList = await api(base, fx.member.token, 'GET', '/v1/projects', {
      workspaceId: fx.ws,
    });
    expect(memberList.status).toBe(200);
    expect(memberList.body.projects.some((p: { id: string }) => p.id === project.id)).toBe(true);

    const outsiderList = await api(base, fx.outsider.token, 'GET', '/v1/projects', {
      workspaceId: fx.ws,
    });
    expect(outsiderList.body.projects.some((p: { id: string }) => p.id === project.id)).toBe(
      false,
    );

    const adminList = await api(base, fx.admin.token, 'GET', '/v1/projects', {
      workspaceId: fx.ws,
    });
    expect(adminList.body.projects.some((p: { id: string }) => p.id === project.id)).toBe(true);

    // direct fetch: outsider gets a 404 indistinguishable from absent
    const direct = await api(base, fx.outsider.token, 'GET', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
    });
    expect(direct.status).toBe(404);

    // project member and global_admin (not a project member) both see it
    const byMember = await api(base, fx.member.token, 'GET', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
    });
    expect(byMember.status).toBe(200);
    expect(byMember.body.members.some((m: { userId: string }) => m.userId === fx.member.id)).toBe(
      true,
    );
    const byAdmin = await api(base, fx.admin.token, 'GET', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
    });
    expect(byAdmin.status).toBe(200);
  });

  it('project.edit: member 403, lead 200, non-lead project_admin 403, global_admin 200', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, { name: 'Edit', key: 'EDT' });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);

    const byMember = await api(base, fx.member.token, 'PATCH', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
      body: { name: 'Hacked' },
    });
    expect(byMember.status).toBe(403);

    const byLead = await api(base, fx.lead.token, 'PATCH', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
      body: { name: 'Edited', color: '#22AA66' },
    });
    expect(byLead.status).toBe(200);
    expect(byLead.body.project.name).toBe('Edited');

    // a project_admin who is a member but NOT the lead cannot edit
    const admin2Project = await createProjectViaApi(base, fx.admin, fx.ws, {
      name: 'Admin project',
      key: 'ADM',
    });
    await addMemberViaApi(base, fx.admin, fx.ws, admin2Project.id, fx.lead.id);
    const nonLead = await api(base, fx.lead.token, 'PATCH', `/v1/projects/${admin2Project.id}`, {
      workspaceId: fx.ws,
      body: { name: 'Not mine' },
    });
    expect(nonLead.status).toBe(403);

    const byAdmin = await api(base, fx.admin.token, 'PATCH', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
      body: { description: 'admin touch' },
    });
    expect(byAdmin.status).toBe(200);
  });

  it('changing the lead requires a workspace member and adds them to the project', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, { name: 'Lead', key: 'LED' });

    const ghost = await api(base, fx.lead.token, 'PATCH', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
      body: { leadUserId: 'dev-ghost-user' },
    });
    expect(ghost.status).toBe(404);

    const handover = await api(base, fx.lead.token, 'PATCH', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
      body: { leadUserId: fx.member.id },
    });
    expect(handover.status).toBe(200);
    expect(handover.body.project.leadUserId).toBe(fx.member.id);

    const members = await api(base, fx.member.token, 'GET', `/v1/projects/${project.id}/members`, {
      workspaceId: fx.ws,
    });
    expect(members.status).toBe(200);
    const memberRow = members.body.members.find(
      (m: { userId: string }) => m.userId === fx.member.id,
    );
    expect(memberRow.isLead).toBe(true);
  });

  it('member management: manage-gated, workspace members only, lead protected', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, { name: 'Mem', key: 'MEM' });

    // outsider cannot even see the project -> 404
    const byOutsider = await api(base, fx.outsider.token, 'POST', `/v1/projects/${project.id}/members`, {
      workspaceId: fx.ws,
      body: { userId: fx.outsider.id },
    });
    expect(byOutsider.status).toBe(404);

    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);

    // a plain project member cannot manage members -> 403
    const byMember = await api(base, fx.member.token, 'POST', `/v1/projects/${project.id}/members`, {
      workspaceId: fx.ws,
      body: { userId: fx.outsider.id },
    });
    expect(byMember.status).toBe(403);

    // non-workspace user -> 404
    const ghost = await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/members`, {
      workspaceId: fx.ws,
      body: { userId: 'dev-ghost-user' },
    });
    expect(ghost.status).toBe(404);

    // adding twice is idempotent (200 the second time)
    const again = await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/members`, {
      workspaceId: fx.ws,
      body: { userId: fx.member.id },
    });
    expect(again.status).toBe(200);

    // candidates: manage-gated; outsider appears, member does not
    const candidates = await api(
      base,
      fx.lead.token,
      'GET',
      `/v1/projects/${project.id}/members/candidates`,
      { workspaceId: fx.ws },
    );
    expect(candidates.status).toBe(200);
    const ids = candidates.body.candidates.map((m: { userId: string }) => m.userId);
    expect(ids).toContain(fx.outsider.id);
    expect(ids).not.toContain(fx.member.id);
    const candidatesDenied = await api(
      base,
      fx.member.token,
      'GET',
      `/v1/projects/${project.id}/members/candidates`,
      { workspaceId: fx.ws },
    );
    expect(candidatesDenied.status).toBe(403);

    // the lead cannot be removed while still lead (even by themselves)
    const removeLead = await api(
      base,
      fx.lead.token,
      'DELETE',
      `/v1/projects/${project.id}/members/${fx.lead.id}`,
      { workspaceId: fx.ws },
    );
    expect(removeLead.status).toBe(409);

    // removing a normal member works
    const remove = await api(
      base,
      fx.lead.token,
      'DELETE',
      `/v1/projects/${project.id}/members/${fx.member.id}`,
      { workspaceId: fx.ws },
    );
    expect(remove.status).toBe(204);
    const removedAgain = await api(
      base,
      fx.lead.token,
      'DELETE',
      `/v1/projects/${project.id}/members/${fx.member.id}`,
      { workspaceId: fx.ws },
    );
    expect(removedAgain.status).toBe(404);

    // global_admin CAN force-remove the lead directly, clearing the lead slot
    // (project_admin leads cannot do this — must reassign the lead first)
    const removeLeadAsAdmin = await api(
      base,
      fx.admin.token,
      'DELETE',
      `/v1/projects/${project.id}/members/${fx.lead.id}`,
      { workspaceId: fx.ws },
    );
    expect(removeLeadAsAdmin.status).toBe(204);
    const afterLeadRemoved = await api(base, fx.admin.token, 'GET', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
    });
    expect(afterLeadRemoved.body.project.leadUserId).toBeNull();
  });

  it('EMAIL: adding a member (actor != addee) notifies + emails them; re-adding does neither', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, { name: 'Notif', key: 'NTF' });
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
      // lead adds the member (another user) -> notification + email
      const add = await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/members`, {
        workspaceId: fx.ws,
        body: { userId: fx.member.id },
      });
      expect(add.status).toBe(201);

      const rows = await sql`
        select id from notifications
        where workspace_id = ${fx.ws} and user_id = ${fx.member.id} and type = 'project.added'
          and payload->>'projectId' = ${project.id}
      `;
      expect(rows.length).toBe(1);
      expect(sent.filter((m) => m.to === fx.member.email)).toHaveLength(1);

      // re-adding the same member (added === false) -> neither notification nor email
      const before = sent.length;
      const again = await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/members`, {
        workspaceId: fx.ws,
        body: { userId: fx.member.id },
      });
      expect(again.status).toBe(200);
      const afterRows = await sql`
        select id from notifications
        where workspace_id = ${fx.ws} and user_id = ${fx.member.id} and type = 'project.added'
          and payload->>'projectId' = ${project.id}
      `;
      expect(afterRows.length).toBe(1);
      expect(sent.length).toBe(before);
    } finally {
      resetEmailService();
    }
  });

  it('project.delete: member 403, lead deletes, project becomes 404', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, { name: 'Del', key: 'DEL' });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);

    const byMember = await api(base, fx.member.token, 'DELETE', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
    });
    expect(byMember.status).toBe(403);

    const byLead = await api(base, fx.lead.token, 'DELETE', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
    });
    expect(byLead.status).toBe(204);

    const gone = await api(base, fx.lead.token, 'GET', `/v1/projects/${project.id}`, {
      workspaceId: fx.ws,
    });
    expect(gone.status).toBe(404);
  });

  it('TENANT ISOLATION: project routes fail closed across workspaces', async () => {
    const xProject = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Isolated',
      key: 'ISO',
    });

    // stranger (workspace Y) presenting workspace X header -> 403 at the gate
    for (const [method, path, body] of [
      ['GET', '/v1/projects', undefined],
      ['POST', '/v1/projects', { name: 'smuggle', key: 'SMG' }],
      ['GET', `/v1/projects/${xProject.id}`, undefined],
      ['GET', `/v1/projects/${xProject.id}/board`, undefined],
      ['GET', `/v1/projects/${xProject.id}/backlog`, undefined],
      ['GET', `/v1/projects/${xProject.id}/sprints`, undefined],
      ['GET', `/v1/projects/${xProject.id}/activity`, undefined],
      ['GET', `/v1/projects/${xProject.id}/timeline`, undefined],
    ] as const) {
      const res = await api(base, strangerToken, method, path, { workspaceId: fx.ws, body });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(Object.keys(res.body)).toEqual(['error']);
    }

    // stranger using their OWN workspace header cannot reach X's project by id
    const crossFetch = await api(base, strangerToken, 'GET', `/v1/projects/${xProject.id}`, {
      workspaceId: wsY,
    });
    expect(crossFetch.status).toBe(404);

    // and X's global_admin cannot see Y's projects through workspace X
    const yProjects = await api(base, strangerToken, 'GET', '/v1/projects', { workspaceId: wsY });
    const xView = await api(base, fx.admin.token, 'GET', '/v1/projects', { workspaceId: fx.ws });
    const yIds = new Set(yProjects.body.projects.map((p: { id: string }) => p.id));
    for (const p of xView.body.projects as { id: string }[]) {
      expect(yIds.has(p.id)).toBe(false);
    }
  });

  it('malformed project ids are 404, not 500', async () => {
    const res = await api(base, fx.lead.token, 'GET', '/v1/projects/not-a-uuid', {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(404);
  });
});
