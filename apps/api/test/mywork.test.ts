/**
 * "My Work" view integration tests (Wave 3 data-features):
 * combines tasks assigned to me across projects + my dated personal tasks,
 * with owner/project visibility and tenant isolation enforced in SQL.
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

const DUE_T1 = '2026-07-15T09:00:00.000Z';
const DUE_PT1 = '2026-07-16T09:00:00.000Z';

describe.skipIf(!dbUrl)('My Work view (integration)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  let projectId: string;
  let foreignWs: string;

  const myworkTitles = async (token: string, ws: string): Promise<string[]> => {
    const res = await api(base, token, 'GET', '/v1/tasks?view=mywork&tz=UTC', { workspaceId: ws });
    expect(res.status).toBe(200);
    return (res.body.tasks as { title: string }[]).map((t) => t.title);
  };

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'mywork');

    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'My Work Project',
      key: 'MWP',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);

    // Assigned to the MEMBER — appears in the member's My Work.
    await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'Assigned to member',
      assigneeId: fx.member.id,
      dueAt: DUE_T1,
    });
    // Assigned to the LEAD — must NOT appear in the member's My Work.
    await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'Assigned to lead',
      assigneeId: fx.lead.id,
    });

    // Member's personal tasks: one dated (appears), one undated (excluded).
    await api(base, fx.member.token, 'POST', '/v1/tasks', {
      workspaceId: fx.ws,
      body: { title: 'My dated personal', dueAt: DUE_PT1 },
    });
    await api(base, fx.member.token, 'POST', '/v1/tasks', {
      workspaceId: fx.ws,
      body: { title: 'My undated personal' },
    });

    // A workspace the member is NOT part of (tenant-isolation probe).
    foreignWs = await createWorkspaceViaApi(base, fx.admin.token, 'Foreign WS');
  });

  afterAll(async () => {
    await server?.close();
  });

  it('shows my assigned project tasks + my dated personal tasks', async () => {
    const titles = await myworkTitles(fx.member.token, fx.ws);
    expect(titles).toContain('Assigned to member');
    expect(titles).toContain('My dated personal');
  });

  it('excludes undated personal tasks and tasks assigned to others', async () => {
    const titles = await myworkTitles(fx.member.token, fx.ws);
    expect(titles).not.toContain('My undated personal');
    expect(titles).not.toContain('Assigned to lead');
  });

  it("does not leak another user's personal tasks", async () => {
    // The lead sees the task assigned to them, never the member's personal one.
    const titles = await myworkTitles(fx.lead.token, fx.ws);
    expect(titles).toContain('Assigned to lead');
    expect(titles).not.toContain('My dated personal');
  });

  it('the outsider (workspace member, no project, no dated tasks) sees nothing', async () => {
    const titles = await myworkTitles(fx.outsider.token, fx.ws);
    expect(titles).not.toContain('Assigned to member');
    expect(titles).not.toContain('My dated personal');
  });

  it('sidebar counts include a mywork total (assigned + dated personal)', async () => {
    const res = await api(base, fx.member.token, 'GET', '/v1/sidebar/counts?tz=UTC', {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    // exactly the two open items above; the undated personal task is excluded.
    expect(res.body.counts.mywork).toBe(2);
  });

  it('TENANT ISOLATION: mywork with a foreign X-Workspace-Id -> 403', async () => {
    const res = await api(base, fx.member.token, 'GET', '/v1/tasks?view=mywork&tz=UTC', {
      workspaceId: foreignWs,
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });
});
