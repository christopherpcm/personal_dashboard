/**
 * POST /v1/workspaces gating: a brand-new user (zero memberships) may
 * bootstrap their first workspace; anyone with existing memberships needs
 * global_admin in at least one of them.
 */
import { afterAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('POST /v1/workspaces gating (integration)', () => {
  const servers: RunningServer[] = [];

  afterAll(async () => {
    for (const s of servers) await s.close();
  });

  async function boot() {
    const server = await startTestServer(dbUrl);
    servers.push(server);
    return server.url;
  }

  it('a brand-new user with zero memberships can bootstrap their first workspace', async () => {
    const base = await boot();
    const token = await devLogin(base, 'wc-fresh@flowtick.dev', 'Fresh');
    const res = await api(base, token, 'POST', '/v1/workspaces', { body: { name: 'First WS' } });
    expect(res.status).toBe(201);
    expect(res.body.workspace.role).toBe('global_admin');
  });

  it('a global_admin of an existing workspace can create an additional one', async () => {
    const base = await boot();
    const token = await devLogin(base, 'wc-admin@flowtick.dev', 'Admin');
    await createWorkspaceViaApi(base, token, 'Workspace One');
    const res = await api(base, token, 'POST', '/v1/workspaces', { body: { name: 'Workspace Two' } });
    expect(res.status).toBe(201);
  });

  it('a plain member of an existing workspace cannot create an additional one', async () => {
    const base = await boot();
    const adminToken = await devLogin(base, 'wc-owner-1@flowtick.dev', 'Owner');
    const wsId = await createWorkspaceViaApi(base, adminToken, 'Owned WS');
    await api(base, adminToken, 'POST', `/v1/workspaces/${wsId}/invites`, {
      workspaceId: wsId,
      body: { email: 'wc-member@flowtick.dev', role: 'member' },
    });

    const memberToken = await devLogin(base, 'wc-member@flowtick.dev', 'Member');
    const res = await api(base, memberToken, 'POST', '/v1/workspaces', { body: { name: 'Sneaky WS' } });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('a project_admin of an existing workspace cannot create an additional one', async () => {
    const base = await boot();
    const adminToken = await devLogin(base, 'wc-owner-2@flowtick.dev', 'Owner2');
    const wsId = await createWorkspaceViaApi(base, adminToken, 'Owned WS 2');
    await api(base, adminToken, 'POST', `/v1/workspaces/${wsId}/invites`, {
      workspaceId: wsId,
      body: { email: 'wc-projectadmin@flowtick.dev', role: 'project_admin' },
    });

    const paToken = await devLogin(base, 'wc-projectadmin@flowtick.dev', 'ProjectAdmin');
    const res = await api(base, paToken, 'POST', '/v1/workspaces', { body: { name: 'Sneaky WS 2' } });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });
});
