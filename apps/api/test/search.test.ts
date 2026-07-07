/**
 * Global search (plan.md §6.8): ILIKE across task titles/descriptions +
 * comments, STRICTLY visibility-scoped. Proves no cross-user leakage of
 * personal tasks, no non-member leakage of project tasks, and full tenant
 * isolation.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';
import { createPersonalTaskViaApi } from './notifyHelpers';

const dbUrl = inject('dbUrl');

const MARKER = 'zebrafish'; // unique token so hits are deterministic

describe.skipIf(!dbUrl)('search visibility (integration)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  let projectId: string;
  let personalTaskId: string;
  let projectTaskId: string;

  const search = (token: string, ws: string, q: string) =>
    api(base, token, 'GET', `/v1/search?q=${encodeURIComponent(q)}`, { workspaceId: ws });

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'sea');

    // member's PERSONAL task — title + description match
    const personal = await createPersonalTaskViaApi(base, fx.member, fx.ws, {
      title: `secret ${MARKER} plan`,
      descriptionMd: `notes about the ${MARKER} initiative`,
    });
    personalTaskId = personal.id;

    // project task — member + lead can see; outsider cannot
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Search project',
      key: 'SEA',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);
    const ptask = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: `${MARKER} sprint work`,
    });
    projectTaskId = ptask.id;

    // comment on the project task (comment search surface)
    await api(base, fx.lead.token, 'POST', `/v1/tasks/${projectTaskId}/comments`, {
      workspaceId: fx.ws,
      body: { bodyMd: `deep in the comments: ${MARKER} details` },
    });
  });

  afterAll(async () => {
    await server?.close();
  });

  it('owner finds their personal task by title AND description', async () => {
    const res = await search(fx.member.token, fx.ws, MARKER);
    expect(res.status).toBe(200);
    const ids = res.body.tasks.map((t: { id: string }) => t.id);
    expect(ids).toContain(personalTaskId);
    expect(ids).toContain(projectTaskId);

    const byDesc = await search(fx.member.token, fx.ws, 'initiative');
    expect(byDesc.body.tasks.map((t: { id: string }) => t.id)).toEqual([personalTaskId]);
    expect(byDesc.body.tasks[0].snippet).toContain('initiative');
  });

  it("NO CROSS-USER LEAKAGE: another member never sees someone's personal task", async () => {
    const res = await search(fx.lead.token, fx.ws, MARKER);
    expect(res.status).toBe(200);
    const ids = res.body.tasks.map((t: { id: string }) => t.id);
    expect(ids).not.toContain(personalTaskId); // lead can't see member's personal task
    expect(ids).toContain(projectTaskId); // but sees the project task

    // even the global admin cannot see personal tasks of others
    const admin = await search(fx.admin.token, fx.ws, MARKER);
    expect(admin.body.tasks.map((t: { id: string }) => t.id)).not.toContain(personalTaskId);
    expect(admin.body.tasks.map((t: { id: string }) => t.id)).toContain(projectTaskId);
  });

  it('project tasks + their comments are hidden from workspace members outside the project', async () => {
    const res = await search(fx.outsider.token, fx.ws, MARKER);
    expect(res.status).toBe(200);
    expect(res.body.tasks).toHaveLength(0);
    expect(res.body.comments).toHaveLength(0);
  });

  it('comments are searchable for project members', async () => {
    const res = await search(fx.member.token, fx.ws, 'deep in the comments');
    expect(res.status).toBe(200);
    expect(res.body.comments).toHaveLength(1);
    expect(res.body.comments[0].taskId).toBe(projectTaskId);
    expect(res.body.comments[0].taskTitle).toBe(`${MARKER} sprint work`);
    expect(res.body.comments[0].snippet).toContain(MARKER);
  });

  it('TENANT ISOLATION: other workspaces see nothing; foreign header -> 403', async () => {
    const strangerToken = await devLogin(base, 'sea-stranger@flowtick.dev', 'Sea Stranger');
    const wsY = await createWorkspaceViaApi(base, strangerToken, 'sea other ws');

    const gate = await search(strangerToken, fx.ws, MARKER);
    expect(gate.status).toBe(403);

    const own = await search(strangerToken, wsY, MARKER);
    expect(own.status).toBe(200);
    expect(own.body.tasks).toHaveLength(0);
    expect(own.body.comments).toHaveLength(0);
  });

  it('ILIKE wildcards in the query are escaped (literal match only)', async () => {
    await createPersonalTaskViaApi(base, fx.member, fx.ws, { title: 'progress 100% done' });
    const res = await search(fx.member.token, fx.ws, '100%');
    expect(res.status).toBe(200);
    expect(res.body.tasks).toHaveLength(1);
    expect(res.body.tasks[0].title).toBe('progress 100% done');

    // a bare % must NOT match everything
    const bare = await search(fx.member.token, fx.ws, '%');
    expect(bare.status).toBe(200);
    expect(bare.body.tasks.map((t: { title: string }) => t.title)).toEqual([
      'progress 100% done',
    ]);
  });

  it('validation: missing q -> 400', async () => {
    const res = await api(base, fx.member.token, 'GET', '/v1/search', { workspaceId: fx.ws });
    expect(res.status).toBe(400);
  });
});
