/**
 * /v1/task-templates integration tests (Wave 3 data-features): owner-scoped
 * CRUD, jsonb payload round-trip, owner privacy, tenant isolation — plus the
 * additive tasks.durationMinutes PATCH/create round-trip.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

const PAYLOAD = {
  title: 'Weekly review',
  descriptionMd: 'Reflect on the week',
  priority: 'high' as const,
  tagNames: ['review', 'planning'],
  subtasks: [{ title: 'List wins' }, { title: 'List blockers' }],
  checklist: [{ text: 'Clear inbox' }],
  durationMinutes: 45,
};

describe.skipIf(!dbUrl)('task templates + duration (integration)', () => {
  let server: RunningServer;
  let base: string;
  let tokenA: string;
  let tokenB: string;
  let wsX: string;
  let wsY: string;
  let templateId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    tokenA = await devLogin(base, 'tpl-a@flowtick.dev', 'Tpl A');
    tokenB = await devLogin(base, 'tpl-b@flowtick.dev', 'Tpl B');
    wsX = await createWorkspaceViaApi(base, tokenA, 'Tpl X');
    wsY = await createWorkspaceViaApi(base, tokenB, 'Tpl Y');
    await api(base, tokenA, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'tpl-b@flowtick.dev', role: 'member' },
    });
    await api(base, tokenB, 'GET', '/v1/workspaces'); // accept invite
  });

  afterAll(async () => {
    await server?.close();
  });

  it('creates a template and round-trips the jsonb payload', async () => {
    const res = await api(base, tokenA, 'POST', '/v1/task-templates', {
      workspaceId: wsX,
      body: { name: 'Weekly review', payload: PAYLOAD },
    });
    expect(res.status).toBe(201);
    expect(res.body.template.name).toBe('Weekly review');
    expect(res.body.template.payload).toEqual(PAYLOAD);
    templateId = res.body.template.id;
  });

  it('lists and fetches the owner templates', async () => {
    const list = await api(base, tokenA, 'GET', '/v1/task-templates', { workspaceId: wsX });
    expect(list.status).toBe(200);
    expect(list.body.templates.map((t: { id: string }) => t.id)).toContain(templateId);

    const one = await api(base, tokenA, 'GET', `/v1/task-templates/${templateId}`, {
      workspaceId: wsX,
    });
    expect(one.status).toBe(200);
    expect(one.body.template.id).toBe(templateId);
  });

  it('renames and re-bodies via PATCH', async () => {
    const res = await api(base, tokenA, 'PATCH', `/v1/task-templates/${templateId}`, {
      workspaceId: wsX,
      body: { name: 'Weekly review v2', payload: { ...PAYLOAD, title: 'Weekly review v2' } },
    });
    expect(res.status).toBe(200);
    expect(res.body.template.name).toBe('Weekly review v2');
    expect(res.body.template.payload.title).toBe('Weekly review v2');
  });

  it('rejects an invalid payload (empty title)', async () => {
    const res = await api(base, tokenA, 'POST', '/v1/task-templates', {
      workspaceId: wsX,
      body: { name: 'Bad', payload: { title: '' } },
    });
    expect(res.status).toBe(400);
  });

  it('OWNER PRIVACY: user B (same workspace) sees none of A templates', async () => {
    const list = await api(base, tokenB, 'GET', '/v1/task-templates', { workspaceId: wsX });
    expect(list.status).toBe(200);
    expect(list.body.templates).toEqual([]);

    const one = await api(base, tokenB, 'GET', `/v1/task-templates/${templateId}`, {
      workspaceId: wsX,
    });
    expect(one.status).toBe(404);
  });

  it('TENANT ISOLATION: template routes with a foreign X-Workspace-Id -> 403', async () => {
    for (const [method, path, body] of [
      ['GET', '/v1/task-templates', undefined],
      ['POST', '/v1/task-templates', { name: 'x', payload: { title: 'x' } }],
    ] as const) {
      const res = await api(base, tokenA, method, path, { workspaceId: wsY, body });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
    }
  });

  it('deletes a template (then 404)', async () => {
    const del = await api(base, tokenA, 'DELETE', `/v1/task-templates/${templateId}`, {
      workspaceId: wsX,
    });
    expect(del.status).toBe(204);
    const gone = await api(base, tokenA, 'GET', `/v1/task-templates/${templateId}`, {
      workspaceId: wsX,
    });
    expect(gone.status).toBe(404);
  });

  it('tasks.durationMinutes round-trips through create + PATCH', async () => {
    const created = await api(base, tokenA, 'POST', '/v1/tasks', {
      workspaceId: wsX,
      body: { title: 'Sized task', durationMinutes: 30 },
    });
    expect(created.status).toBe(201);
    expect(created.body.task.durationMinutes).toBe(30);
    const id = created.body.task.id;

    const patched = await api(base, tokenA, 'PATCH', `/v1/tasks/${id}`, {
      workspaceId: wsX,
      body: { durationMinutes: 120 },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.task.durationMinutes).toBe(120);

    const cleared = await api(base, tokenA, 'PATCH', `/v1/tasks/${id}`, {
      workspaceId: wsX,
      body: { durationMinutes: null },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.task.durationMinutes).toBeNull();
  });
});
