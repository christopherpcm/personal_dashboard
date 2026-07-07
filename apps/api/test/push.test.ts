/**
 * Web Push endpoints (plan.md §6.5/§11): vapid key exposure, subscribe
 * validation, unsubscribe scoping, disabled mode (no VAPID env), tenant
 * isolation on the new routes.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import webpush from 'web-push';
import type { RunningServer } from '../src/server';
import { configurePushService, resetPushService } from '../src/notify/pushService';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('web push endpoints (integration)', () => {
  let server: RunningServer;
  let base: string;
  let token: string;
  let ws: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    token = await devLogin(base, 'push-user@flowtick.dev', 'Push User');
    ws = await createWorkspaceViaApi(base, token, 'push ws');
  });

  afterAll(async () => {
    resetPushService();
    await server?.close();
  });

  it('vapid-public-key: null when disabled, the key when configured', async () => {
    resetPushService();
    const disabled = await api(base, token, 'GET', '/v1/push/vapid-public-key', {
      workspaceId: ws,
    });
    expect(disabled.status).toBe(200);
    expect(disabled.body).toEqual({ publicKey: null, enabled: false });

    const keys = webpush.generateVAPIDKeys();
    configurePushService({
      vapidPublicKey: keys.publicKey,
      send: async () => ({ statusCode: 201 }),
    });
    const enabled = await api(base, token, 'GET', '/v1/push/vapid-public-key', {
      workspaceId: ws,
    });
    expect(enabled.body).toEqual({ publicKey: keys.publicKey, enabled: true });
  });

  it('subscribe validation: bad endpoint / missing keys -> 400', async () => {
    const badUrl = await api(base, token, 'POST', '/v1/push/subscribe', {
      workspaceId: ws,
      body: { endpoint: 'not-a-url', keys: { p256dh: 'k', auth: 'a' } },
    });
    expect(badUrl.status).toBe(400);

    const noKeys = await api(base, token, 'POST', '/v1/push/subscribe', {
      workspaceId: ws,
      body: { endpoint: 'https://push.example.com/x' },
    });
    expect(noKeys.status).toBe(400);

    const partialKeys = await api(base, token, 'POST', '/v1/push/subscribe', {
      workspaceId: ws,
      body: { endpoint: 'https://push.example.com/x', keys: { p256dh: 'k' } },
    });
    expect(partialKeys.status).toBe(400);
  });

  it('subscribe is idempotent per endpoint; unsubscribe removes own device only', async () => {
    const endpoint = 'https://push.example.com/device-A';
    const first = await api(base, token, 'POST', '/v1/push/subscribe', {
      workspaceId: ws,
      body: { endpoint, keys: { p256dh: 'k1', auth: 'a1' } },
    });
    expect(first.status).toBe(201);
    const second = await api(base, token, 'POST', '/v1/push/subscribe', {
      workspaceId: ws,
      body: { endpoint, keys: { p256dh: 'k2', auth: 'a2' } },
    });
    expect(second.status).toBe(201);
    expect(second.body.subscription.id).toBe(first.body.subscription.id); // upsert

    // another user cannot unsubscribe this endpoint
    const otherToken = await devLogin(base, 'push-other@flowtick.dev', 'Push Other');
    const otherWs = await createWorkspaceViaApi(base, otherToken, 'push other ws');
    const foreign = await api(base, otherToken, 'DELETE', '/v1/push/subscribe', {
      workspaceId: otherWs,
      body: { endpoint },
    });
    expect(foreign.status).toBe(404);

    const gone = await api(base, token, 'DELETE', '/v1/push/subscribe', {
      workspaceId: ws,
      body: { endpoint },
    });
    expect(gone.status).toBe(204);

    const again = await api(base, token, 'DELETE', '/v1/push/subscribe', {
      workspaceId: ws,
      body: { endpoint },
    });
    expect(again.status).toBe(404);
  });

  it('TENANT ISOLATION: push routes 401 without a token, 403 with a foreign workspace', async () => {
    const anon = await api(base, null, 'GET', '/v1/push/vapid-public-key', { workspaceId: ws });
    expect(anon.status).toBe(401);

    const strangerToken = await devLogin(base, 'push-stranger@flowtick.dev', 'Push Stranger');
    const res = await api(base, strangerToken, 'POST', '/v1/push/subscribe', {
      workspaceId: ws, // not a member of this workspace
      body: { endpoint: 'https://push.example.com/z', keys: { p256dh: 'k', auth: 'a' } },
    });
    expect(res.status).toBe(403);
  });
});
