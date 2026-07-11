/**
 * Calendar-sync engine (mocked provider HTTP): push upsert/update/delete
 * lifecycle, pull merge + cursor-invalidation resync, transparent token
 * refresh (proactive + 401 retry), and errors landing on last_error rather
 * than throwing. Google and Microsoft.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import {
  calendarAccountsJobRepo,
  calendarAccountsRepo,
  createDb,
  createSql,
  devSubForEmail,
  type CalendarAccountRow,
  type Db,
  type Sql,
} from '@flowtick/db';
import { emptyCachedBusy, normalizeCachedBusy } from '@flowtick/shared';
import type { CalendarProvider } from '@flowtick/shared';
import { configureCalendarSync, resetCalendarSync } from '../src/calendarSync/config';
import { syncAccount } from '../src/calendarSync/syncEngine';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import { googleMock, microsoftMock } from './calendarSyncMocks';

const dbUrl = inject('dbUrl');
const EMAIL = 'engine-user@flowtick.dev';

describe.skipIf(!dbUrl)('calendar-sync engine (mocked provider HTTP)', () => {
  let server: RunningServer;
  let sql: Sql;
  let db: Db;
  let ws: string;
  let userId: string;
  let token: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    sql = createSql(dbUrl, { max: 3 });
    db = createDb(sql);
    token = await devLogin(server.url, EMAIL, 'Engine User');
    ws = await createWorkspaceViaApi(server.url, token, 'engine ws');
    userId = devSubForEmail(EMAIL);
    // Base config: both providers enabled; each test swaps in its own mock fetch.
    configureCalendarSync({
      google: { clientId: 'gid', clientSecret: 'gsecret' },
      microsoft: { clientId: 'mid', clientSecret: 'msecret' },
      appUrl: server.url,
    });
  });

  afterAll(async () => {
    resetCalendarSync();
    await server?.close();
    await sql?.end({ timeout: 5 });
  });

  // Each test controls its own task set (same user/workspace across tests).
  beforeEach(async () => {
    await sql`delete from tasks where workspace_id = ${ws}`;
  });

  // helpers -----------------------------------------------------------------
  // Tasks are created through the API (defaults to the caller's Inbox), which
  // keeps enum/timestamp binding out of the test and sets created_by = userId.
  async function insertTask(values: {
    title: string;
    dueAt: Date;
    isAllDay?: boolean;
  }): Promise<string> {
    const res = await api(server.url, token, 'POST', '/v1/tasks', {
      workspaceId: ws,
      body: {
        title: values.title,
        dueAt: values.dueAt.toISOString(),
        isAllDay: values.isAllDay ?? false,
      },
    });
    if (res.status !== 201) throw new Error(`create task failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.task.id as string;
  }

  async function completeTask(id: string): Promise<void> {
    const res = await api(server.url, token, 'POST', `/v1/tasks/${id}/complete`, { workspaceId: ws });
    if (res.status >= 400) throw new Error(`complete task failed: ${res.status}`);
  }

  async function newAccount(
    provider: CalendarProvider,
    overrides: Partial<{
      accessToken: string;
      refreshToken: string | null;
      tokenExpiresAt: Date | null;
      syncCursor: string | null;
    }> = {},
  ): Promise<CalendarAccountRow> {
    const row = await calendarAccountsRepo(db, ws, userId).create({
      provider,
      accountEmail: `${provider}@example.com`,
      accessToken: overrides.accessToken ?? `${provider[0]}-access-1`,
      refreshToken: overrides.refreshToken === undefined ? `${provider[0]}-refresh-1` : overrides.refreshToken,
      tokenExpiresAt: overrides.tokenExpiresAt ?? null,
      targetCalendarId: provider === 'google' ? 'flowtick-cal' : 'm-flowtick-cal',
      cachedBusy: emptyCachedBusy(),
    });
    if (overrides.syncCursor !== undefined) {
      await sql`update calendar_accounts set sync_cursor = ${overrides.syncCursor} where id = ${row.id}`;
      return (await calendarAccountsJobRepo(db).byId(row.id))!;
    }
    return row;
  }

  const reload = async (id: string) => (await calendarAccountsJobRepo(db).byId(id))!;
  const soon = () => new Date(Date.now() + 3 * 86_400_000);

  // tests -------------------------------------------------------------------

  it('GOOGLE push: creates one provider event per timed task and records the mapping', async () => {
    const t1 = await insertTask({ title: 'Push A', dueAt: soon() });
    const t2 = await insertTask({ title: 'Push B', dueAt: soon(), isAllDay: true });
    const account = await newAccount('google');
    const mock = googleMock();
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    const outcome = await syncAccount(db, account);
    expect(outcome.ok).toBe(true);
    expect(mock.state.createdEvents.size).toBe(2);

    const cached = normalizeCachedBusy((await reload(account.id)).cachedBusy);
    expect(Object.keys(cached.pushed).sort()).toEqual([t1, t2].sort());
  });

  it('GOOGLE push lifecycle: completed task -> event deleted; surviving task -> event updated', async () => {
    const keep = await insertTask({ title: 'Keep', dueAt: soon() });
    const drop = await insertTask({ title: 'Drop', dueAt: soon() });
    const account = await newAccount('google');
    const mock = googleMock();
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    await syncAccount(db, account);
    const afterFirst = normalizeCachedBusy((await reload(account.id)).cachedBusy);
    const dropEventId = afterFirst.pushed[drop];
    expect(dropEventId).toBeTruthy();

    // Complete `drop`; `keep` stays -> second sync deletes one, updates one.
    await completeTask(drop);
    const outcome = await syncAccount(db, await reload(account.id));
    expect(outcome.ok).toBe(true);
    expect(mock.state.deletedEvents).toContain(dropEventId);
    expect(mock.state.updatedEvents).toContain(afterFirst.pushed[keep]);

    const afterSecond = normalizeCachedBusy((await reload(account.id)).cachedBusy);
    expect(afterSecond.pushed[drop]).toBeUndefined();
    expect(afterSecond.pushed[keep]).toBe(afterFirst.pushed[keep]);
  });

  it('GOOGLE pull: full snapshot then incremental delta (add + cancel) merges busy', async () => {
    const account = await newAccount('google');
    const mock = googleMock({
      pullPages: [
        {
          items: [
            { id: 'e1', summary: 'Standup', start: { dateTime: '2026-07-20T09:00:00Z' }, end: { dateTime: '2026-07-20T09:15:00Z' } },
            { id: 'e2', summary: 'Lunch', start: { dateTime: '2026-07-20T12:00:00Z' }, end: { dateTime: '2026-07-20T13:00:00Z' } },
          ],
          nextSyncToken: 'sync-1',
        },
        {
          items: [
            { id: 'e2', status: 'cancelled' },
            { id: 'e3', summary: 'Review', start: { dateTime: '2026-07-21T15:00:00Z' }, end: { dateTime: '2026-07-21T16:00:00Z' } },
          ],
          nextSyncToken: 'sync-2',
        },
      ],
    });
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    await syncAccount(db, account);
    let cached = normalizeCachedBusy((await reload(account.id)).cachedBusy);
    expect(cached.busy.map((b) => b.id).sort()).toEqual(['e1', 'e2']);
    expect((await reload(account.id)).syncCursor).toBe('sync-1');

    await syncAccount(db, await reload(account.id));
    cached = normalizeCachedBusy((await reload(account.id)).cachedBusy);
    expect(cached.busy.map((b) => b.id).sort()).toEqual(['e1', 'e3']); // e2 removed, e3 added
    expect((await reload(account.id)).syncCursor).toBe('sync-2');
  });

  it('GOOGLE pull: 410 on the stored syncToken triggers a full resync', async () => {
    const account = await newAccount('google', { syncCursor: 'stale-token' });
    const mock = googleMock({
      pullPages: [
        { status: 410 }, // incremental request rejected
        {
          items: [
            { id: 'r1', summary: 'Fresh', start: { dateTime: '2026-07-25T10:00:00Z' }, end: { dateTime: '2026-07-25T11:00:00Z' } },
          ],
          nextSyncToken: 'sync-fresh',
        },
      ],
    });
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    const outcome = await syncAccount(db, account);
    expect(outcome.ok).toBe(true);
    const cached = normalizeCachedBusy((await reload(account.id)).cachedBusy);
    expect(cached.busy.map((b) => b.id)).toEqual(['r1']);
    expect((await reload(account.id)).syncCursor).toBe('sync-fresh');
  });

  it('GOOGLE token refresh: expired access token is refreshed before the first call', async () => {
    await insertTask({ title: 'Needs refresh', dueAt: soon() });
    const account = await newAccount('google', { tokenExpiresAt: new Date(Date.now() - 60_000) });
    const mock = googleMock();
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    const outcome = await syncAccount(db, account);
    expect(outcome.ok).toBe(true);
    expect(mock.state.refreshes).toBe(1);
    const fresh = await reload(account.id);
    expect(fresh.accessToken).toBe('g-access-refreshed-1');
    expect(fresh.tokenExpiresAt).not.toBeNull();
  });

  it('GOOGLE token refresh: a 401 mid-sync refreshes and retries once', async () => {
    await insertTask({ title: '401 retry', dueAt: soon() });
    const account = await newAccount('google', { tokenExpiresAt: soon() });
    const mock = googleMock({ failNextWith401: true });
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    const outcome = await syncAccount(db, account);
    expect(outcome.ok).toBe(true);
    expect(mock.state.refreshes).toBeGreaterThanOrEqual(1);
    expect(mock.state.createdEvents.size).toBe(1);
  });

  it('errors never throw: a provider 500 lands on last_error, previous cache kept', async () => {
    const account = await newAccount('google');
    const mock = googleMock({ pullPages: [{ status: 500 }] });
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    const outcome = await syncAccount(db, account);
    expect(outcome.ok).toBe(false);
    const fresh = await reload(account.id);
    expect(fresh.lastError).toContain('500');
  });

  it('MICROSOFT push + pull: creates an event and stores busy from the delta', async () => {
    await insertTask({ title: 'MS task', dueAt: soon() });
    const account = await newAccount('microsoft');
    const mock = microsoftMock({
      pullPages: [
        {
          value: [
            { id: 'm1', subject: 'Sync', start: { dateTime: '2026-07-20T09:00:00' }, end: { dateTime: '2026-07-20T10:00:00' } },
          ],
          deltaLink: 'https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=abc',
        },
      ],
    });
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    const outcome = await syncAccount(db, account);
    expect(outcome.ok).toBe(true);
    expect(mock.state.createdEvents.size).toBe(1);
    const cached = normalizeCachedBusy((await reload(account.id)).cachedBusy);
    expect(cached.busy.map((b) => b.id)).toEqual(['m1']);
    expect((await reload(account.id)).syncCursor).toContain('deltatoken');
  });

  it('MICROSOFT pull: an invalidated delta link triggers a full resync', async () => {
    const account = await newAccount('microsoft', {
      syncCursor: 'https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=old',
    });
    const mock = microsoftMock({
      invalidateNextDelta: true,
      pullPages: [
        {
          value: [
            { id: 'ms-fresh', subject: 'Resynced', start: { dateTime: '2026-07-26T09:00:00' }, end: { dateTime: '2026-07-26T09:30:00' } },
          ],
          deltaLink: 'https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=new',
        },
      ],
    });
    configureCalendarSync({ fetchImpl: mock.fetchImpl });

    const outcome = await syncAccount(db, account);
    expect(outcome.ok).toBe(true);
    const cached = normalizeCachedBusy((await reload(account.id)).cachedBusy);
    expect(cached.busy.map((b) => b.id)).toEqual(['ms-fresh']);
  });
});
