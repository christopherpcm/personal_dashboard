import { afterAll, describe, expect, inject, it } from 'vitest';
import { sign } from 'hono/jwt';
import { devSubForEmail } from '@flowtick/db';
import { loadEnv } from '../src/env';
import { createVerifier, DevVerifier, extractRoleClaim, type TokenClaims } from '../src/auth/verifier';
import { api, devLogin, startTestServer } from './helpers';
import type { RunningServer } from '../src/server';

const dbUrl = inject('dbUrl');

const baseEnv = { DATABASE_URL: 'postgres://x:y@localhost:5432/z' };

describe('extractRoleClaim', () => {
  it('extracts a valid role from custom:role', () => {
    expect(extractRoleClaim({ 'custom:role': 'project_admin' })).toBe('project_admin');
  });

  it('extracts each of the three known roles', () => {
    expect(extractRoleClaim({ 'custom:role': 'member' })).toBe('member');
    expect(extractRoleClaim({ 'custom:role': 'global_admin' })).toBe('global_admin');
  });

  it('returns undefined for an unrecognized role value', () => {
    expect(extractRoleClaim({ 'custom:role': 'super-admin' })).toBeUndefined();
  });

  it('returns undefined when custom:role is absent', () => {
    expect(extractRoleClaim({})).toBeUndefined();
  });

  it('returns undefined when custom:role is not a string', () => {
    expect(extractRoleClaim({ 'custom:role': 123 })).toBeUndefined();
  });
});

describe('loadEnv', () => {
  it('production without Cognito config is a hard boot failure', () => {
    expect(() => loadEnv({ ...baseEnv, NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toThrow(
      /COGNITO_USER_POOL_ID/,
    );
  });

  it('production with Cognito config boots', () => {
    const env = loadEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      COGNITO_USER_POOL_ID: 'us-east-1_abc123',
      COGNITO_CLIENT_ID: 'client123',
      COGNITO_REGION: 'us-east-1',
    } as NodeJS.ProcessEnv);
    expect(env.isProd).toBe(true);
    expect(env.cognito?.userPoolId).toBe('us-east-1_abc123');
  });

  it('cognito pool without client id is rejected', () => {
    expect(() =>
      loadEnv({ ...baseEnv, COGNITO_USER_POOL_ID: 'us-east-1_abc123' } as NodeJS.ProcessEnv),
    ).toThrow(/COGNITO_CLIENT_ID/);
  });

  it('missing DATABASE_URL is rejected', () => {
    expect(() => loadEnv({} as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/);
  });

  it('dev mode without Cognito selects the DevVerifier', () => {
    const env = loadEnv({ ...baseEnv } as NodeJS.ProcessEnv);
    expect(createVerifier(env)).toBeInstanceOf(DevVerifier);
  });

  it('AUTO_PROVISION_WORKSPACE_ID is null when unset', () => {
    const env = loadEnv({ ...baseEnv } as NodeJS.ProcessEnv);
    expect(env.autoProvisionWorkspaceId).toBeNull();
  });

  it('AUTO_PROVISION_WORKSPACE_ID is passed through when set', () => {
    const env = loadEnv({
      ...baseEnv,
      AUTO_PROVISION_WORKSPACE_ID: '11111111-1111-1111-1111-111111111111',
    } as NodeJS.ProcessEnv);
    expect(env.autoProvisionWorkspaceId).toBe('11111111-1111-1111-1111-111111111111');
  });
});

describe('DevVerifier', () => {
  it('verifies HS256 tokens and extracts claims', async () => {
    const secret = 'test-secret';
    const now = Math.floor(Date.now() / 1000);
    const token = await sign(
      { sub: devSubForEmail('a@b.dev'), email: 'a@b.dev', name: 'A B', iat: now, exp: now + 60 },
      secret,
      'HS256',
    );
    const verifier = new DevVerifier(secret);
    const claims = await verifier.verify(token);
    expect(claims).toEqual({ sub: devSubForEmail('a@b.dev'), email: 'a@b.dev', name: 'A B' });
  });

  it('rejects tokens signed with a different secret', async () => {
    const token = await sign({ sub: 'dev-x', email: 'x@y.dev' }, 'other-secret', 'HS256');
    await expect(new DevVerifier('test-secret').verify(token)).rejects.toThrow();
  });

  it('rejects expired tokens', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await sign(
      { sub: 'dev-x', email: 'x@y.dev', exp: now - 10 },
      'test-secret',
      'HS256',
    );
    await expect(new DevVerifier('test-secret').verify(token)).rejects.toThrow();
  });
});

describe.skipIf(!dbUrl)('dev login route (integration)', () => {
  const servers: RunningServer[] = [];

  afterAll(async () => {
    for (const s of servers) await s.close();
  });

  it('mints tokens with sub = "dev-" + short email hash', async () => {
    const server = await startTestServer(dbUrl);
    servers.push(server);
    const token = await devLogin(server.url, 'contract@flowtick.dev', 'Contract Tester');

    const me = await api(server.url, token, 'GET', '/v1/me');
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(devSubForEmail('contract@flowtick.dev'));
    expect(me.body.user.email).toBe('contract@flowtick.dev');
    expect(me.body.user.displayName).toBe('Contract Tester');
  });

  it('is 404 in production (route never registered)', async () => {
    const stubVerifier = {
      verify: async (): Promise<TokenClaims> => ({ sub: 'prod-user', email: 'p@x.dev' }),
    };
    const server = await startTestServer(dbUrl, { isProd: true, verifier: stubVerifier });
    servers.push(server);

    const res = await fetch(`${server.url}/v1/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'x@y.dev' }),
    });
    expect(res.status).toBe(404);
  });

  it('validates the body with the shared schema', async () => {
    const server = await startTestServer(dbUrl);
    servers.push(server);
    const res = await fetch(`${server.url}/v1/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('invalid_request');
  });
});

describe.skipIf(!dbUrl)('auto-provisioning from an Entra role claim (integration)', () => {
  const servers: RunningServer[] = [];

  afterAll(async () => {
    for (const s of servers) await s.close();
  });

  function stubVerifierFor(claimsByToken: Record<string, TokenClaims>) {
    return {
      verify: async (token: string): Promise<TokenClaims> => {
        const claims = claimsByToken[token];
        if (!claims) throw new Error('unknown test token');
        return claims;
      },
    };
  }

  it('CAPS the claimed role at the default (member) — red-team RT-1', async () => {
    const adminClaims: TokenClaims = { sub: 'entra-admin', email: 'entra-admin@flowtick.dev' };
    const newPersonClaims: TokenClaims = {
      sub: 'entra-newperson',
      email: 'entra-newperson@flowtick.dev',
      role: 'project_admin',
    };
    const verifier = stubVerifierFor({
      'admin-token': adminClaims,
      'new-person-token': newPersonClaims,
    });

    // First server: create the workspace as admin (no auto-provision needed for this call).
    const bootServer = await startTestServer(dbUrl, { verifier });
    servers.push(bootServer);
    const wsRes = await api(bootServer.url, 'admin-token', 'POST', '/v1/workspaces', {
      body: { name: 'Auto Provision Integration WS' },
    });
    expect(wsRes.status).toBe(201);
    const workspaceId = wsRes.body.workspace.id as string;

    // Second server: same DB, auto-provisioning enabled for that workspace.
    const server = await startTestServer(dbUrl, {
      verifier,
      autoProvisionWorkspaceId: workspaceId,
    });
    servers.push(server);

    const meRes = await api(server.url, 'new-person-token', 'GET', '/v1/me');
    expect(meRes.status).toBe(200);
    const membership = (meRes.body.workspaces as Array<{ id: string; role: string }>).find(
      (w) => w.id === workspaceId,
    );
    expect(membership).toBeDefined();
    // `custom:role` is a user-writable Cognito attribute, so by default it
    // cannot buy elevation — the claim asked for project_admin, it gets member.
    expect(membership?.role).toBe('member');
  });

  it('honours the claimed role when the operator opts in via AUTO_PROVISION_MAX_ROLE', async () => {
    const adminClaims: TokenClaims = { sub: 'entra-admin-3', email: 'entra-admin-3@flowtick.dev' };
    const elevatedClaims: TokenClaims = {
      sub: 'entra-elevated',
      email: 'entra-elevated@flowtick.dev',
      role: 'project_admin',
    };
    const verifier = stubVerifierFor({
      'admin-token-3': adminClaims,
      'elevated-token': elevatedClaims,
    });

    const bootServer = await startTestServer(dbUrl, { verifier });
    servers.push(bootServer);
    const wsRes = await api(bootServer.url, 'admin-token-3', 'POST', '/v1/workspaces', {
      body: { name: 'Auto Provision OptIn WS' },
    });
    const workspaceId = wsRes.body.workspace.id as string;

    const server = await startTestServer(dbUrl, {
      verifier,
      autoProvisionWorkspaceId: workspaceId,
      autoProvisionMaxRole: 'project_admin',
    });
    servers.push(server);

    const meRes = await api(server.url, 'elevated-token', 'GET', '/v1/me');
    const membership = (meRes.body.workspaces as Array<{ id: string; role: string }>).find(
      (w) => w.id === workspaceId,
    );
    expect(membership?.role).toBe('project_admin');
  });

  it('still refuses global_admin when the cap is project_admin', async () => {
    const adminClaims: TokenClaims = { sub: 'entra-admin-4', email: 'entra-admin-4@flowtick.dev' };
    const takeoverClaims: TokenClaims = {
      sub: 'entra-takeover',
      email: 'entra-takeover@flowtick.dev',
      role: 'global_admin',
    };
    const verifier = stubVerifierFor({
      'admin-token-4': adminClaims,
      'takeover-token': takeoverClaims,
    });

    const bootServer = await startTestServer(dbUrl, { verifier });
    servers.push(bootServer);
    const wsRes = await api(bootServer.url, 'admin-token-4', 'POST', '/v1/workspaces', {
      body: { name: 'Auto Provision Takeover WS' },
    });
    const workspaceId = wsRes.body.workspace.id as string;

    const server = await startTestServer(dbUrl, {
      verifier,
      autoProvisionWorkspaceId: workspaceId,
      autoProvisionMaxRole: 'project_admin',
    });
    servers.push(server);

    const meRes = await api(server.url, 'takeover-token', 'GET', '/v1/me');
    const membership = (meRes.body.workspaces as Array<{ id: string; role: string }>).find(
      (w) => w.id === workspaceId,
    );
    expect(membership?.role).toBe('project_admin'); // clamped, NOT global_admin
  });

  it('defaults to member when the token carries no role claim', async () => {
    const adminClaims: TokenClaims = { sub: 'entra-admin-2', email: 'entra-admin-2@flowtick.dev' };
    const noRoleClaims: TokenClaims = { sub: 'entra-norole', email: 'entra-norole@flowtick.dev' };
    const verifier = stubVerifierFor({
      'admin-token-2': adminClaims,
      'no-role-token': noRoleClaims,
    });

    const bootServer = await startTestServer(dbUrl, { verifier });
    servers.push(bootServer);
    const wsRes = await api(bootServer.url, 'admin-token-2', 'POST', '/v1/workspaces', {
      body: { name: 'Auto Provision Default Role WS' },
    });
    const workspaceId = wsRes.body.workspace.id as string;

    const server = await startTestServer(dbUrl, {
      verifier,
      autoProvisionWorkspaceId: workspaceId,
    });
    servers.push(server);

    const meRes = await api(server.url, 'no-role-token', 'GET', '/v1/me');
    const membership = (meRes.body.workspaces as Array<{ id: string; role: string }>).find(
      (w) => w.id === workspaceId,
    );
    expect(membership?.role).toBe('member');
  });

  it('does not auto-provision when AUTO_PROVISION_WORKSPACE_ID is unset', async () => {
    const claims: TokenClaims = { sub: 'entra-noauto', email: 'entra-noauto@flowtick.dev' };
    const verifier = stubVerifierFor({ 'noauto-token': claims });
    const server = await startTestServer(dbUrl, { verifier }); // no autoProvisionWorkspaceId
    servers.push(server);

    const meRes = await api(server.url, 'noauto-token', 'GET', '/v1/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.workspaces).toEqual([]);
  });
});
