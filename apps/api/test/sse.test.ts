/**
 * SSE mechanics tests (plan.md §11 + §12): single-use tickets, live publish,
 * `last=` resume replay, `reset` on unknown ids, and LISTEN/NOTIFY fan-out
 * across TWO app instances sharing one Postgres.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SSE_RETRY_MS } from '@flowtick/shared';
import type { RunningServer } from '../src/server';
import {
  api,
  createWorkspaceViaApi,
  devLogin,
  issueTicket,
  SseTestClient,
  sleep,
  startTestServer,
} from './helpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('SSE (integration, real Postgres LISTEN/NOTIFY)', () => {
  let serverA: RunningServer;
  let serverB: RunningServer;
  let token: string;
  let ws: string;

  beforeAll(async () => {
    // two app instances, one database (like a rolling deploy overlap)
    serverA = await startTestServer(dbUrl);
    serverB = await startTestServer(dbUrl);
    token = await devLogin(serverA.url, 'sse@flowtick.dev', 'SSE Tester');
    ws = await createWorkspaceViaApi(serverA.url, token, 'SSE Workspace');
  });

  afterAll(async () => {
    await serverA?.close();
    await serverB?.close();
  });

  it('tickets are single-use', async () => {
    const { ticket, expiresInMs } = await issueTicket(serverA.url, token, ws);
    expect(expiresInMs).toBe(30_000);

    const first = await SseTestClient.connect(`${serverA.url}/v1/events?ticket=${ticket}`);
    first.close();

    await expect(
      SseTestClient.connect(`${serverA.url}/v1/events?ticket=${ticket}`),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('rejects missing/garbage tickets with the 401 envelope', async () => {
    const missing = await fetch(`${serverA.url}/v1/events`);
    expect(missing.status).toBe(401);
    const body = (await missing.json()) as { error: { code: string } };
    expect(body.error.code).toBe('invalid_ticket');

    await expect(
      SseTestClient.connect(`${serverA.url}/v1/events?ticket=forged-ticket`),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('sends retry: 2000, then delivers published events with monotonic ids', async () => {
    const { ticket } = await issueTicket(serverA.url, token, ws);
    const client = await SseTestClient.connect(`${serverA.url}/v1/events?ticket=${ticket}`);
    try {
      const retryFrame = await client.waitFor((f) => f.retryMs !== undefined);
      expect(retryFrame.retryMs).toBe(SSE_RETRY_MS);

      const created = await api(serverA.url, token, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'sse live list' },
      });
      expect(created.status).toBe(201);

      const evt = await client.waitFor((f) => f.event === 'list.created');
      expect(evt.id).toBeDefined();
      const data = JSON.parse(evt.data ?? '{}');
      expect(data.entityId).toBe(created.body.list.id);
      expect(data.workspaceId).toBe(ws);
      expect(Number(evt.id)).toBe(data.eventId);

      // second event: id strictly increases
      const created2 = await api(serverA.url, token, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'sse live list 2' },
      });
      const evt2 = await client.waitFor(
        (f) =>
          f.event === 'list.created' &&
          f.data !== undefined &&
          JSON.parse(f.data).entityId === created2.body.list.id,
      );
      expect(Number(evt2.id)).toBeGreaterThan(Number(evt.id));
    } finally {
      client.close();
    }
  });

  it('reconnect with last=<seen id> replays only missed events', async () => {
    // connect, observe one event, disconnect
    const { ticket } = await issueTicket(serverA.url, token, ws);
    const client = await SseTestClient.connect(`${serverA.url}/v1/events?ticket=${ticket}`);
    const before = await api(serverA.url, token, 'POST', '/v1/lists', {
      workspaceId: ws,
      body: { name: 'seen before disconnect' },
    });
    const seen = await client.waitFor(
      (f) =>
        f.event === 'list.created' &&
        f.data !== undefined &&
        JSON.parse(f.data).entityId === before.body.list.id,
    );
    client.close();

    // while disconnected, another mutation happens (ring buffer keeps it)
    const missedRes = await api(serverA.url, token, 'POST', '/v1/lists', {
      workspaceId: ws,
      body: { name: 'missed while offline' },
    });
    await sleep(300); // let NOTIFY reach the listener/ring buffer

    // resume with a fresh single-use ticket + last=
    const { ticket: ticket2 } = await issueTicket(serverA.url, token, ws);
    const resumed = await SseTestClient.connect(
      `${serverA.url}/v1/events?ticket=${ticket2}&last=${seen.id}`,
    );
    try {
      const replayed = await resumed.waitFor((f) => f.event === 'list.created');
      const data = JSON.parse(replayed.data ?? '{}');
      expect(data.entityId).toBe(missedRes.body.list.id);
      // no reset frame on a successful resume
      expect(resumed.frames.some((f) => f.event === 'reset')).toBe(false);
      // the already-seen event is NOT replayed
      expect(
        resumed.frames.filter(
          (f) =>
            f.event === 'list.created' &&
            f.data !== undefined &&
            JSON.parse(f.data).entityId === before.body.list.id,
        ),
      ).toHaveLength(0);
    } finally {
      resumed.close();
    }
  });

  it('reconnect with an unknown last= gets event: reset', async () => {
    const { ticket } = await issueTicket(serverA.url, token, ws);
    const client = await SseTestClient.connect(
      `${serverA.url}/v1/events?ticket=${ticket}&last=123456789`,
    );
    try {
      const reset = await client.waitFor((f) => f.event === 'reset');
      expect(JSON.parse(reset.data ?? '{}').reason).toBe('resume_window_lost');
    } finally {
      client.close();
    }
  });

  it('LISTEN/NOTIFY fan-out: mutation on instance A reaches a subscriber on instance B', async () => {
    // ticket issued by B, stream open on B
    const { ticket } = await issueTicket(serverB.url, token, ws);
    const clientOnB = await SseTestClient.connect(`${serverB.url}/v1/events?ticket=${ticket}`);
    try {
      // mutation through instance A
      const created = await api(serverA.url, token, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'cross-instance event' },
      });
      expect(created.status).toBe(201);

      const evt = await clientOnB.waitFor(
        (f) =>
          f.event === 'list.created' &&
          f.data !== undefined &&
          JSON.parse(f.data).entityId === created.body.list.id,
      );
      expect(JSON.parse(evt.data ?? '{}').workspaceId).toBe(ws);
    } finally {
      clientOnB.close();
    }
  });

  it('events are workspace-scoped: another workspace stream stays silent', async () => {
    const otherWs = await createWorkspaceViaApi(serverA.url, token, 'Other SSE WS');
    const { ticket } = await issueTicket(serverA.url, token, otherWs);
    const client = await SseTestClient.connect(`${serverA.url}/v1/events?ticket=${ticket}`);
    try {
      await api(serverA.url, token, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'should not cross workspaces' },
      });
      await sleep(700);
      expect(client.frames.filter((f) => f.event === 'list.created')).toHaveLength(0);
    } finally {
      client.close();
    }
  });

  it('tickets are workspace-bound: subscriber only gets events for the ticket workspace', async () => {
    const { ticket } = await issueTicket(serverA.url, token, ws);
    const client = await SseTestClient.connect(`${serverA.url}/v1/events?ticket=${ticket}`);
    try {
      const created = await api(serverA.url, token, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'bound check' },
      });
      const evt = await client.waitFor(
        (f) =>
          f.event === 'list.created' &&
          f.data !== undefined &&
          JSON.parse(f.data).entityId === created.body.list.id,
      );
      expect(JSON.parse(evt.data ?? '{}').workspaceId).toBe(ws);
    } finally {
      client.close();
    }
  });
});
