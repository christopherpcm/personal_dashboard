/**
 * Notifications read API (plan.md §11):
 *   GET  /v1/notifications?unread=&limit=   (enriched with actor info)
 *   POST /v1/notifications/:id/read
 *   POST /v1/notifications/read-all
 *
 * The rows are written elsewhere (@mentions, assignments, reminder dispatch,
 * digest); notifications are personal — every query is user-scoped.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { NotificationDto } from '@flowtick/shared';
import { notificationsRepo, type EnrichedNotificationRow } from '@flowtick/db';
import { ApiError } from '../../errors';
import { assertUuid } from '../projects/context';
import type { AppDeps, AppEnv } from '../../types';

function toDto(row: EnrichedNotificationRow): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    payload: row.payload,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    actor: row.actorId
      ? { id: row.actorId, displayName: row.actorName, email: row.actorEmail ?? '' }
      : null,
  };
}

export function notificationRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const repo = (c: Context<AppEnv>) =>
    notificationsRepo(deps.db, c.get('workspaceId'), c.get('user').id);

  // GET /v1/notifications?unread=1&limit=50
  app.get('/notifications', async (c) => {
    const unreadOnly = ['1', 'true'].includes(c.req.query('unread') ?? '');
    const limitRaw = Number(c.req.query('limit') ?? '50');
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? limitRaw : 50;
    const r = repo(c);
    const [rows, unreadCount] = await Promise.all([
      r.list({ unreadOnly, limit }),
      r.unreadCount(),
    ]);
    return c.json({ notifications: rows.map(toDto), unreadCount });
  });

  // POST /v1/notifications/:id/read
  app.post('/notifications/:id/read', async (c) => {
    const id = assertUuid(c.req.param('id'), 'Notification');
    const row = await repo(c).markRead(id);
    if (!row) throw new ApiError(404, 'not_found', 'Notification not found');
    return c.json({ notification: { id: row.id, readAt: row.readAt } });
  });

  // POST /v1/notifications/read-all
  app.post('/notifications/read-all', async (c) => {
    const updated = await repo(c).markAllRead();
    return c.json({ updated });
  });

  return app;
}
