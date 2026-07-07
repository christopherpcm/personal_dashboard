/**
 * Notifications read model (plan.md §6.5 / §11): the rows are written by
 * @mentions, assignments, the reminder dispatcher and the daily digest;
 * this repo powers GET /v1/notifications + mark-read.
 *
 * Every query injects workspace_id AND user_id — notifications are personal
 * entities (visible only to their recipient).
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../client';
import { notifications, users } from '../schema';

export interface EnrichedNotificationRow {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  readAt: Date | null;
  createdAt: Date;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
}

/** Plain insert for background jobs (reminder dispatch, digest). */
export async function insertNotification(
  db: Db,
  values: { workspaceId: string; userId: string; type: string; payload: Record<string, unknown> },
) {
  const rows = await db.insert(notifications).values(values).returning();
  const row = rows[0];
  if (!row) throw new Error('notification insert returned no row');
  return row;
}

export type NotificationsRepo = ReturnType<typeof notificationsRepo>;

export function notificationsRepo(db: Db, workspaceId: string, userId: string) {
  const own = () =>
    and(eq(notifications.workspaceId, workspaceId), eq(notifications.userId, userId));

  return {
    /** Newest first, enriched with the acting user (payload.byUserId). */
    async list(opts: { unreadOnly?: boolean; limit?: number } = {}): Promise<
      EnrichedNotificationRow[]
    > {
      const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
      return db
        .select({
          id: notifications.id,
          type: notifications.type,
          payload: sql<Record<string, unknown>>`${notifications.payload}`,
          readAt: notifications.readAt,
          createdAt: notifications.createdAt,
          actorId: users.id,
          actorName: users.displayName,
          actorEmail: users.email,
        })
        .from(notifications)
        .leftJoin(users, eq(users.id, sql`${notifications.payload}->>'byUserId'`))
        .where(and(own(), opts.unreadOnly ? isNull(notifications.readAt) : undefined))
        .orderBy(desc(notifications.createdAt))
        .limit(limit);
    },

    async unreadCount(): Promise<number> {
      const rows = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(own(), isNull(notifications.readAt)));
      return rows[0]?.count ?? 0;
    },

    /** Idempotent: re-reading an already-read notification is a no-op (returns row). */
    async markRead(id: string) {
      const rows = await db
        .update(notifications)
        .set({ readAt: sql`coalesce(read_at, now())` })
        .where(and(eq(notifications.id, id), own()))
        .returning();
      return rows[0] ?? null;
    },

    async markAllRead(): Promise<number> {
      const rows = await db
        .update(notifications)
        .set({ readAt: sql`now()` })
        .where(and(own(), isNull(notifications.readAt)))
        .returning({ id: notifications.id });
      return rows.length;
    },
  };
}
