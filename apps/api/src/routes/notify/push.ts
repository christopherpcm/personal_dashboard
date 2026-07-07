/**
 * Web Push endpoints (plan.md §11):
 *   GET    /v1/push/vapid-public-key   ({ publicKey: null } when disabled)
 *   POST   /v1/push/subscribe          (endpoint + p256dh/auth keys)
 *   DELETE /v1/push/subscribe          (by endpoint, own device only)
 *
 * push_subscriptions is user-device-scoped (plan.md §4) — no workspace
 * column; the routes still sit behind the workspace gate like everything
 * else, so tenancy is validated before any row is touched.
 */
import { Hono } from 'hono';
import { pushSubscribeInput, pushUnsubscribeInput } from '@flowtick/shared';
import { pushRepo } from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import { getVapidPublicKey, isPushEnabled } from '../../notify/pushService';
import type { AppDeps, AppEnv } from '../../types';

export function pushRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/push/vapid-public-key
  app.get('/push/vapid-public-key', (c) =>
    c.json({ publicKey: getVapidPublicKey(), enabled: isPushEnabled() }),
  );

  // POST /v1/push/subscribe
  app.post('/push/subscribe', async (c) => {
    const input = await parseBody(c, pushSubscribeInput);
    const row = await pushRepo(deps.db).upsert(c.get('user').id, {
      endpoint: input.endpoint,
      keys: input.keys,
      userAgent: input.userAgent ?? c.req.header('user-agent'),
    });
    return c.json({ subscription: { id: row.id, endpoint: row.endpoint } }, 201);
  });

  // DELETE /v1/push/subscribe
  app.delete('/push/subscribe', async (c) => {
    const input = await parseBody(c, pushUnsubscribeInput);
    const removed = await pushRepo(deps.db).deleteByEndpoint(c.get('user').id, input.endpoint);
    if (!removed) throw new ApiError(404, 'not_found', 'Subscription not found');
    return c.body(null, 204);
  });

  return app;
}
