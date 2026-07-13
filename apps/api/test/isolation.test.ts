/**
 * The two CI-gating isolation tests (plan.md §5.6 / §12) + membership gate
 * + admin permission behavior, against a real Postgres and the real HTTP app.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('workspace isolation (integration)', () => {
  let server: RunningServer;
  let base: string;
  let tokenA: string; // user A: admin of workspace X
  let tokenB: string; // user B: admin of workspace Y, later member of X
  let wsX: string;
  let wsY: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    tokenA = await devLogin(base, 'iso-a@flowtick.dev', 'Iso A');
    tokenB = await devLogin(base, 'iso-b@flowtick.dev', 'Iso B');
    wsX = await createWorkspaceViaApi(base, tokenA, 'Workspace X');
    wsY = await createWorkspaceViaApi(base, tokenB, 'Workspace Y');
  });

  afterAll(async () => {
    await server?.close();
  });

  it('auth: 401 without or with an invalid token', async () => {
    const noToken = await api(base, null, 'GET', '/v1/me');
    expect(noToken.status).toBe(401);
    expect(noToken.body.error.code).toBe('unauthorized');

    const badToken = await api(base, 'garbage.token.here', 'GET', '/v1/me');
    expect(badToken.status).toBe(401);
    expect(badToken.body.error.code).toBe('invalid_token');
  });

  it('bootstrap routes work with zero memberships (new user)', async () => {
    const tokenC = await devLogin(base, 'iso-c@flowtick.dev');
    const res = await api(base, tokenC, 'GET', '/v1/workspaces');
    expect(res.status).toBe(200);
    expect(res.body.workspaces).toEqual([]);

    const me = await api(base, tokenC, 'GET', '/v1/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('iso-c@flowtick.dev');
  });

  it('creator becomes global_admin and gets an Inbox list', async () => {
    const me = await api(base, tokenA, 'GET', '/v1/me');
    const ws = me.body.workspaces.find((w: { id: string }) => w.id === wsX);
    expect(ws.role).toBe('global_admin');

    const lists = await api(base, tokenA, 'GET', '/v1/lists', { workspaceId: wsX });
    expect(lists.status).toBe(200);
    expect(lists.body.lists.some((l: { isInbox: boolean }) => l.isInbox)).toBe(true);
  });

  it('workspace-scoped routes without X-Workspace-Id -> 400 envelope', async () => {
    const res = await api(base, tokenA, 'GET', '/v1/lists');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('workspace_header_missing');
  });

  it('TENANT ISOLATION: user A calling with X-Workspace-Id of workspace Y -> 403, zero rows', async () => {
    for (const [method, path, body] of [
      ['GET', '/v1/lists', undefined],
      ['POST', '/v1/lists', { name: 'smuggled' }],
      [`GET`, `/v1/workspaces/${wsY}/members`, undefined],
      ['POST', `/v1/workspaces/${wsY}/invites`, { email: 'x@x.dev' }],
      ['POST', '/v1/events/ticket', undefined],
    ] as const) {
      const res = await api(base, tokenA, method, path, { workspaceId: wsY, body });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      // zero rows: the envelope is the ONLY payload
      expect(Object.keys(res.body)).toEqual(['error']);
    }

    // and nothing leaked into workspace Y: B sees only their own inbox
    const yLists = await api(base, tokenB, 'GET', '/v1/lists', { workspaceId: wsY });
    expect(yLists.status).toBe(200);
    expect(yLists.body.lists).toHaveLength(1);
    expect(yLists.body.lists[0].name).toBe('Inbox');
  });

  it('nonexistent/malformed workspace ids fail closed with 403', async () => {
    const ghost = await api(base, tokenA, 'GET', '/v1/lists', {
      workspaceId: '00000000-0000-4000-8000-000000000000',
    });
    expect(ghost.status).toBe(403);

    const malformed = await api(base, tokenA, 'GET', '/v1/lists', {
      workspaceId: 'not-a-uuid; DROP TABLE lists;',
    });
    expect(malformed.status).toBe(403);
  });

  it('invite flow: admin invites B by email; B joins on next authenticated request', async () => {
    const invite = await api(base, tokenA, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'iso-b@flowtick.dev', role: 'member' },
    });
    expect(invite.status).toBe(201);
    expect(invite.body.invite.email).toBe('iso-b@flowtick.dev');

    // duplicate open invite -> 200 with the existing row
    const dup = await api(base, tokenA, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'iso-b@flowtick.dev' },
    });
    expect(dup.status).toBe(200);
    expect(dup.body.invite.id).toBe(invite.body.invite.id);

    // any authenticated request by B accepts the invite (login side effect)
    const bWorkspaces = await api(base, tokenB, 'GET', '/v1/workspaces');
    expect(bWorkspaces.status).toBe(200);
    const joined = bWorkspaces.body.workspaces.find((w: { id: string }) => w.id === wsX);
    expect(joined).toBeDefined();
    expect(joined.role).toBe('member');

    // B got an Inbox in workspace X too
    const bLists = await api(base, tokenB, 'GET', '/v1/lists', { workspaceId: wsX });
    expect(bLists.body.lists.some((l: { isInbox: boolean }) => l.isInbox)).toBe(true);

    // inviting an existing member -> 409
    const again = await api(base, tokenA, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'iso-b@flowtick.dev' },
    });
    expect(again.status).toBe(409);
  });

  it('PERSONAL PRIVACY: user B (same workspace) cannot read user A personal lists', async () => {
    const created = await api(base, tokenA, 'POST', '/v1/lists', {
      workspaceId: wsX,
      body: { name: 'A secret plans' },
    });
    expect(created.status).toBe(201);
    const secretId = created.body.list.id as string;

    // B's collection view: zero of A's rows
    const bLists = await api(base, tokenB, 'GET', '/v1/lists', { workspaceId: wsX });
    expect(bLists.status).toBe(200);
    expect(
      bLists.body.lists.some(
        (l: { id: string; name: string }) => l.id === secretId || l.name === 'A secret plans',
      ),
    ).toBe(false);

    // direct fetch: indistinguishable from nonexistent
    const direct = await api(base, tokenB, 'GET', `/v1/lists/${secretId}`, { workspaceId: wsX });
    expect(direct.status).toBe(404);
    expect(direct.body.error.code).toBe('not_found');

    // even the GLOBAL ADMIN of another account cannot see it: A is admin,
    // B's personal list is invisible to A as well
    const bCreated = await api(base, tokenB, 'POST', '/v1/lists', {
      workspaceId: wsX,
      body: { name: 'B private notes' },
    });
    const aView = await api(base, tokenA, 'GET', `/v1/lists/${bCreated.body.list.id}`, {
      workspaceId: wsX,
    });
    expect(aView.status).toBe(404);
  });

  it('member management is admin-gated; roles change via PATCH', async () => {
    // B is a plain member of X -> cannot list members or invite
    const denied = await api(base, tokenB, 'GET', `/v1/workspaces/${wsX}/members`, {
      workspaceId: wsX,
    });
    expect(denied.status).toBe(403);

    const deniedInvite = await api(base, tokenB, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'nobody@flowtick.dev' },
    });
    expect(deniedInvite.status).toBe(403);

    // A (global_admin) can list members
    const members = await api(base, tokenA, 'GET', `/v1/workspaces/${wsX}/members`, {
      workspaceId: wsX,
    });
    expect(members.status).toBe(200);
    expect(members.body.members).toHaveLength(2);

    // promote B to project_admin — can now view members + invite, but
    // still cannot change roles or remove members (global_admin only).
    const bId = members.body.members.find(
      (m: { email: string }) => m.email === 'iso-b@flowtick.dev',
    ).userId;
    const patch = await api(base, tokenA, 'PATCH', `/v1/workspaces/${wsX}/members/${bId}`, {
      workspaceId: wsX,
      body: { role: 'project_admin' },
    });
    expect(patch.status).toBe(200);
    expect(patch.body.member.role).toBe('project_admin');

    const nowAllowed = await api(base, tokenB, 'GET', `/v1/workspaces/${wsX}/members`, {
      workspaceId: wsX,
    });
    expect(nowAllowed.status).toBe(200);

    const nowAllowedInvite = await api(base, tokenB, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'invited-by-project-admin@flowtick.dev' },
    });
    expect(nowAllowedInvite.status).toBe(201);

    const stillDeniedRoleChange = await api(
      base,
      tokenB,
      'PATCH',
      `/v1/workspaces/${wsX}/members/${bId}`,
      { workspaceId: wsX, body: { role: 'global_admin' } },
    );
    expect(stillDeniedRoleChange.status).toBe(403);

    // project_admin cannot invite someone AS global_admin (no self-service peers)
    const deniedGlobalAdminInvite = await api(base, tokenB, 'POST', `/v1/workspaces/${wsX}/invites`, {
      workspaceId: wsX,
      body: { email: 'sneaky-global-admin@flowtick.dev', role: 'global_admin' },
    });
    expect(deniedGlobalAdminInvite.status).toBe(403);

    // unknown member -> 404
    const missing = await api(base, tokenA, 'PATCH', `/v1/workspaces/${wsX}/members/dev-ghost`, {
      workspaceId: wsX,
      body: { role: 'member' },
    });
    expect(missing.status).toBe(404);

    // path/header workspace mismatch -> 403
    const mismatch = await api(base, tokenA, 'GET', `/v1/workspaces/${wsY}/members`, {
      workspaceId: wsX,
    });
    expect(mismatch.status).toBe(403);
  });

  it('cannot demote the last global_admin', async () => {
    const meB = await api(base, tokenB, 'GET', '/v1/me');
    const bId = meB.body.user.id as string;
    const res = await api(base, tokenB, 'PATCH', `/v1/workspaces/${wsY}/members/${bId}`, {
      workspaceId: wsY,
      body: { role: 'member' },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('conflict');
  });

  it('healthz pings the database', async () => {
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('unknown routes get the 404 envelope', async () => {
    const res = await fetch(`${base}/definitely-not-here`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });
});
