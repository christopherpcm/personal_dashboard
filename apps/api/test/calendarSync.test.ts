/**
 * Calendar-sync routes (integration): config gating, OAuth connect authorize
 * URL, single-use state + callback rejection/success, manual sync, busy
 * overlay range filtering, disconnect, owner scoping + tenant isolation.
 * Provider HTTP is mocked via configureCalendarSync({ fetchImpl }).
 */
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  calendarAccountsRepo,
  createDb,
  createSql,
  devSubForEmail,
  type Db,
  type Sql,
} from '@flowtick/db';
import { configureCalendarSync, resetCalendarSync } from '../src/calendarSync/config';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import { googleMock } from './calendarSyncMocks';

const dbUrl = inject('dbUrl');
const EMAIL = 'cs-user@flowtick.dev';

/** Raw GET that does NOT follow redirects (undici hides the 302 otherwise). */
function rawGet(url: string): Promise<{ status: number; location?: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, location: res.headers.location });
    });
    req.on('error', reject);
  });
}

describe.skipIf(!dbUrl)('calendar sync routes (integration)', () => {
  let server: RunningServer;
  let base: string;
  let sql: Sql;
  let db: Db;
  let token: string;
  let ws: string;
  let userId: string;

  beforeAll(async () => {
    resetCalendarSync(); // start disabled — the gating assertions run first
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl, { max: 2 });
    db = createDb(sql);
    token = await devLogin(base, EMAIL, 'CS User');
    ws = await createWorkspaceViaApi(base, token, 'cs ws');
    userId = devSubForEmail(EMAIL);
  });

  afterAll(async () => {
    resetCalendarSync();
    await server?.close();
    await sql?.end({ timeout: 5 });
  });

  it('CONFIG GATING: status reports both providers disabled and no accounts', async () => {
    const res = await api(base, token, 'GET', '/v1/calendar-sync/status', { workspaceId: ws });
    expect(res.status).toBe(200);
    expect(res.body.providers).toEqual({ google: false, microsoft: false });
    expect(res.body.accounts).toEqual([]);
  });

  it('CONFIG GATING: connect 404s for an unconfigured provider', async () => {
    const res = await api(base, token, 'POST', '/v1/calendar-sync/google/connect', {
      workspaceId: ws,
    });
    expect(res.status).toBe(404);
  });

  it('enabling Google (env set) flips the status flag', async () => {
    configureCalendarSync({
      google: { clientId: 'test-google-id', clientSecret: 'test-google-secret' },
      appUrl: base,
      fetchImpl: googleMock().fetchImpl,
    });
    const res = await api(base, token, 'GET', '/v1/calendar-sync/status', { workspaceId: ws });
    expect(res.body.providers).toEqual({ google: true, microsoft: false });
  });

  it('connect returns a well-formed Google authorize URL carrying a state', async () => {
    const res = await api(base, token, 'POST', '/v1/calendar-sync/google/connect', {
      workspaceId: ws,
    });
    expect(res.status).toBe(201);
    const url = new URL(res.body.authorizeUrl);
    expect(url.host).toBe('accounts.google.com');
    expect(url.searchParams.get('client_id')).toBe('test-google-id');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toContain('calendar');
    expect(url.searchParams.get('redirect_uri')).toBe(
      `${base}/v1/calendar-sync/callback/google`,
    );
    expect(url.searchParams.get('state')).toBeTruthy();
  });

  it('callback rejects a bad/expired state (400)', async () => {
    const res = await rawGet(`${base}/v1/calendar-sync/callback/google?code=x&state=bogus-state`);
    expect(res.status).toBe(400);
  });

  it('callback completes the handshake, creates the account, redirects to settings; state is single-use', async () => {
    // mint a fresh state
    const connect = await api(base, token, 'POST', '/v1/calendar-sync/google/connect', {
      workspaceId: ws,
    });
    const state = new URL(connect.body.authorizeUrl).searchParams.get('state')!;

    const cb = await rawGet(
      `${base}/v1/calendar-sync/callback/google?code=fake-code&state=${state}`,
    );
    expect(cb.status).toBe(302);
    expect(cb.location).toContain('/settings?calendar=connected');

    // reusing the same state now fails (single-use)
    const reuse = await rawGet(
      `${base}/v1/calendar-sync/callback/google?code=fake-code&state=${state}`,
    );
    expect(reuse.status).toBe(400);

    const status = await api(base, token, 'GET', '/v1/calendar-sync/status', { workspaceId: ws });
    expect(status.body.accounts).toHaveLength(1);
    expect(status.body.accounts[0]).toMatchObject({
      provider: 'google',
      accountEmail: 'user@gmail.com',
      lastError: null,
    });
  });

  it('manual sync runs the engine and returns a summary', async () => {
    // fresh mock that yields one busy block on pull
    configureCalendarSync({
      fetchImpl: googleMock({
        hasFlowTickCalendar: true,
        pullPages: [
          {
            items: [
              {
                id: 'busy-x',
                summary: 'Meeting',
                start: { dateTime: '2026-07-20T09:00:00Z' },
                end: { dateTime: '2026-07-20T10:00:00Z' },
              },
            ],
            nextSyncToken: 'tok',
          },
        ],
      }).fetchImpl,
    });
    const status = await api(base, token, 'GET', '/v1/calendar-sync/status', { workspaceId: ws });
    const id = status.body.accounts[0].id as string;

    const res = await api(base, token, 'POST', `/v1/calendar-sync/accounts/${id}/sync`, {
      workspaceId: ws,
    });
    expect(res.status).toBe(200);
    expect(res.body.busy).toBe(1);
    expect(res.body.pushed).toBe(0); // this user has no timed tasks
    expect(res.body.account.busyCount).toBe(1);
  });

  it('busy overlay merges cached busy and filters by range', async () => {
    // seed a second account with distinctive busy blocks
    await calendarAccountsRepo(db, ws, userId).create({
      provider: 'microsoft',
      accountEmail: 'seed@outlook.com',
      accessToken: 'seed-access',
      refreshToken: null,
      tokenExpiresAt: null,
      targetCalendarId: 'seed-cal',
      cachedBusy: {
        busy: [
          { id: 's1', start: '2026-07-20T09:00:00Z', end: '2026-07-20T10:00:00Z', subject: 'InRange' },
          { id: 's2', start: '2026-09-01T09:00:00Z', end: '2026-09-01T10:00:00Z', subject: 'OutOfRange' },
        ],
        pushed: {},
      },
    });

    const res = await api(
      base,
      token,
      'GET',
      '/v1/calendar-sync/busy?from=2026-07-01T00:00:00Z&to=2026-08-01T00:00:00Z',
      { workspaceId: ws },
    );
    expect(res.status).toBe(200);
    const subjects = res.body.busy.map((b: { subject: string }) => b.subject);
    expect(subjects).toContain('InRange');
    expect(subjects).not.toContain('OutOfRange');
    // provider event ids are not leaked to the client
    expect(res.body.busy.every((b: { id?: string }) => b.id === undefined)).toBe(true);
  });

  it('disconnect removes the account (204)', async () => {
    const before = await api(base, token, 'GET', '/v1/calendar-sync/status', { workspaceId: ws });
    const id = before.body.accounts[0].id as string;

    const del = await api(base, token, 'DELETE', `/v1/calendar-sync/accounts/${id}`, {
      workspaceId: ws,
    });
    expect(del.status).toBe(204);

    const after = await api(base, token, 'GET', '/v1/calendar-sync/status', { workspaceId: ws });
    expect(after.body.accounts.find((a: { id: string }) => a.id === id)).toBeUndefined();
  });

  it('OWNER SCOPING + TENANT ISOLATION on all routes', async () => {
    const mine = await api(base, token, 'GET', '/v1/calendar-sync/status', { workspaceId: ws });
    const id = mine.body.accounts[0]?.id as string | undefined;

    // same-workspace other member: cannot see or disconnect my accounts
    const otherToken = await devLogin(base, 'cs-other@flowtick.dev', 'CS Other');
    await api(base, token, 'POST', `/v1/workspaces/${ws}/invites`, {
      workspaceId: ws,
      body: { email: 'cs-other@flowtick.dev', role: 'member' },
    });
    await api(base, otherToken, 'GET', '/v1/me'); // accept invite

    const otherStatus = await api(base, otherToken, 'GET', '/v1/calendar-sync/status', {
      workspaceId: ws,
    });
    expect(otherStatus.body.accounts).toEqual([]);
    if (id) {
      const otherDelete = await api(
        base,
        otherToken,
        'DELETE',
        `/v1/calendar-sync/accounts/${id}`,
        { workspaceId: ws },
      );
      expect(otherDelete.status).toBe(404);
      const otherSync = await api(
        base,
        otherToken,
        'POST',
        `/v1/calendar-sync/accounts/${id}/sync`,
        { workspaceId: ws },
      );
      expect(otherSync.status).toBe(404);
    }

    // no token -> 401
    const anon = await api(base, null, 'GET', '/v1/calendar-sync/status', { workspaceId: ws });
    expect(anon.status).toBe(401);

    // non-member -> 403 on every workspace-scoped route
    const strangerToken = await devLogin(base, 'cs-stranger@flowtick.dev', 'CS Stranger');
    const gate = await api(base, strangerToken, 'GET', '/v1/calendar-sync/status', {
      workspaceId: ws,
    });
    expect(gate.status).toBe(403);
    const connectGate = await api(base, strangerToken, 'POST', '/v1/calendar-sync/google/connect', {
      workspaceId: ws,
    });
    expect(connectGate.status).toBe(403);
    const busyGate = await api(base, strangerToken, 'GET', '/v1/calendar-sync/busy', {
      workspaceId: ws,
    });
    expect(busyGate.status).toBe(403);
  });
});
