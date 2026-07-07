/**
 * Web Push subscription store (plan.md §6.5). push_subscriptions is
 * user-device-scoped (global like `users`, NOT tenant-scoped — §4), so the
 * repo scopes by userId, never workspaceId.
 */
import { and, eq } from 'drizzle-orm';
import type { Db } from '../client';
import { pushSubscriptions } from '../schema';

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

export type PushRepo = ReturnType<typeof pushRepo>;

export function pushRepo(db: Db) {
  return {
    /**
     * Idempotent subscribe. `endpoint` is globally unique; if the same browser
     * endpoint re-subscribes (possibly as a different user after re-login),
     * ownership and keys move to the new subscriber.
     */
    async upsert(
      userId: string,
      values: { endpoint: string; keys: { p256dh: string; auth: string }; userAgent?: string },
    ): Promise<PushSubscriptionRow> {
      const rows = await db
        .insert(pushSubscriptions)
        .values({
          userId,
          endpoint: values.endpoint,
          keys: values.keys,
          userAgent: values.userAgent ?? null,
        })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: { userId, keys: values.keys, userAgent: values.userAgent ?? null },
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('push subscription upsert returned no row');
      return row;
    },

    async forUser(userId: string): Promise<PushSubscriptionRow[]> {
      return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    },

    /** Unsubscribe own device. Someone else's endpoint is untouchable (false). */
    async deleteByEndpoint(userId: string, endpoint: string): Promise<boolean> {
      const rows = await db
        .delete(pushSubscriptions)
        .where(
          and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, userId)),
        )
        .returning({ id: pushSubscriptions.id });
      return rows.length > 0;
    },

    /** Prune a dead subscription after a 404/410 send error (any owner). */
    async prune(endpoint: string): Promise<void> {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
    },
  };
}
