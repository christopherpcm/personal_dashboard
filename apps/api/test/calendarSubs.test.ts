/**
 * iCal calendar subscriptions (plan.md §6.4): CRUD + owner scoping, the
 * fetch job parsing real ICS via node-ical, events range filtering, and
 * fetch errors stored on the row (never thrown).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDb, createSql } from '@flowtick/db';
import type { Db, Sql } from '@flowtick/db';
import { runIcalFetch } from '../src/jobs/notifyJobs';
import { configureOutboundFetch, resetOutboundFetch } from '../src/notify/safeFetch';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

const ICS_FIXTURE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//flowtick//test//EN',
  'BEGIN:VEVENT',
  'UID:evt-1@test',
  'SUMMARY:Team standup',
  'DTSTART:20260707T090000Z',
  'DTEND:20260707T091500Z',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:evt-2@test',
  'SUMMARY:Holiday',
  'DTSTART;VALUE=DATE:20260710',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:evt-3@test',
  'SUMMARY:Retro',
  'DTSTART:20260801T140000Z',
  'DTEND:20260801T150000Z',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe.skipIf(!dbUrl)('calendar subscriptions (integration)', () => {
  let server: RunningServer;
  let base: string;
  let sql: Sql;
  let db: Db;
  let token: string;
  let ws: string;
  let icsServer: http.Server;
  let icsUrl: string;
  let serveError = false;

  beforeAll(async () => {
    // The ICS fixture below is served from loopback, which the SSRF guard
    // (audit H-3) blocks by default. Opt in for this suite only.
    configureOutboundFetch({ allowPrivateHosts: true });
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl, { max: 2 });
    db = createDb(sql);
    token = await devLogin(base, 'cal-user@flowtick.dev', 'Cal User');
    ws = await createWorkspaceViaApi(base, token, 'cal ws');

    icsServer = http.createServer((_req, res) => {
      if (serveError) {
        res.writeHead(500);
        res.end('boom');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/calendar' });
      res.end(ICS_FIXTURE);
    });
    await new Promise<void>((resolve) => icsServer.listen(0, '127.0.0.1', resolve));
    icsUrl = `http://127.0.0.1:${(icsServer.address() as AddressInfo).port}/cal.ics`;
  });

  afterAll(async () => {
    resetOutboundFetch();
    await new Promise<void>((resolve) => icsServer.close(() => resolve()));
    await server?.close();
    await sql?.end({ timeout: 5 });
  });

  it('create fetches immediately and caches parsed events', async () => {
    const res = await api(base, token, 'POST', '/v1/calendar-subscriptions', {
      workspaceId: ws,
      body: { icalUrl: icsUrl },
    });
    expect(res.status).toBe(201);
    expect(res.body.subscription.lastError).toBeNull();
    expect(res.body.subscription.eventCount).toBe(3);
    expect(res.body.subscription.lastFetchedAt).not.toBeNull();

    const list = await api(base, token, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    expect(list.body.subscriptions).toHaveLength(1);
  });

  it('events endpoint filters by from/to and flags all-day events', async () => {
    const list = await api(base, token, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    const id = list.body.subscriptions[0].id as string;

    const all = await api(base, token, 'GET', `/v1/calendar-subscriptions/${id}/events`, {
      workspaceId: ws,
    });
    expect(all.status).toBe(200);
    expect(all.body.events).toHaveLength(3);
    const holiday = all.body.events.find((e: { uid: string }) => e.uid === 'evt-2@test');
    expect(holiday.allDay).toBe(true);
    expect(holiday.summary).toBe('Holiday');

    const july = await api(
      base,
      token,
      'GET',
      `/v1/calendar-subscriptions/${id}/events?from=2026-07-01&to=2026-08-01`,
      { workspaceId: ws },
    );
    expect(july.body.events.map((e: { uid: string }) => e.uid).sort()).toEqual([
      'evt-1@test',
      'evt-2@test',
    ]);

    const bad = await api(
      base,
      token,
      'GET',
      `/v1/calendar-subscriptions/${id}/events?from=not-a-date`,
      { workspaceId: ws },
    );
    expect(bad.status).toBe(400);
  });

  it('fetch job errors are stored on the row; the previous cache survives', async () => {
    const list = await api(base, token, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    const id = list.body.subscriptions[0].id as string;

    serveError = true;
    const result = await runIcalFetch({ db });
    expect(result.failed).toBeGreaterThanOrEqual(1);
    serveError = false;

    const after = await api(base, token, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    const sub = after.body.subscriptions.find((s: { id: string }) => s.id === id);
    expect(sub.lastError).toContain('HTTP 500');
    expect(sub.eventCount).toBe(3); // old cache kept

    // successful refetch clears the error
    await runIcalFetch({ db });
    const healed = await api(base, token, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    expect(healed.body.subscriptions[0].lastError).toBeNull();
  });

  it('unreachable host on create: 201 with the error stored, nothing thrown', async () => {
    const res = await api(base, token, 'POST', '/v1/calendar-subscriptions', {
      workspaceId: ws,
      body: { icalUrl: 'http://127.0.0.1:9/nothing.ics' }, // port 9 = discard, refuses
    });
    expect(res.status).toBe(201);
    expect(res.body.subscription.lastError).not.toBeNull();
    expect(res.body.subscription.eventCount).toBe(0);

    // cleanup so runIcalFetch in other tests stays fast
    const del = await api(
      base,
      token,
      'DELETE',
      `/v1/calendar-subscriptions/${res.body.subscription.id}`,
      { workspaceId: ws },
    );
    expect(del.status).toBe(204);
  });

  it('validation: non-URL -> 400', async () => {
    const res = await api(base, token, 'POST', '/v1/calendar-subscriptions', {
      workspaceId: ws,
      body: { icalUrl: 'not a url' },
    });
    expect(res.status).toBe(400);
  });

  it('OWNER SCOPING + TENANT ISOLATION on all routes', async () => {
    const mine = await api(base, token, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    const id = mine.body.subscriptions[0].id as string;

    // same-workspace other member: cannot see or delete my subscription
    const otherToken = await devLogin(base, 'cal-other@flowtick.dev', 'Cal Other');
    await api(base, token, 'POST', `/v1/workspaces/${ws}/invites`, {
      workspaceId: ws,
      body: { email: 'cal-other@flowtick.dev', role: 'member' },
    });
    await api(base, otherToken, 'GET', '/v1/me'); // accept invite

    const otherList = await api(base, otherToken, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    expect(otherList.body.subscriptions).toHaveLength(0);
    const otherDelete = await api(
      base,
      otherToken,
      'DELETE',
      `/v1/calendar-subscriptions/${id}`,
      { workspaceId: ws },
    );
    expect(otherDelete.status).toBe(404);
    const otherEvents = await api(
      base,
      otherToken,
      'GET',
      `/v1/calendar-subscriptions/${id}/events`,
      { workspaceId: ws },
    );
    expect(otherEvents.status).toBe(404);

    // tenant gate
    const strangerToken = await devLogin(base, 'cal-stranger@flowtick.dev', 'Cal Stranger');
    const gate = await api(base, strangerToken, 'GET', '/v1/calendar-subscriptions', {
      workspaceId: ws,
    });
    expect(gate.status).toBe(403);
  });
});
