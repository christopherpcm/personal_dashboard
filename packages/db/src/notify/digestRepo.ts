/**
 * "Plan your day" daily digest queries (plan.md §6.5): per (user, workspace)
 * membership, summarize due-today + overdue OPEN tasks the user can act on
 * (their own personal-list tasks + project tasks assigned to them).
 *
 * The per-user send hour lives in users.prefs->>'digestHour' (default 8) —
 * no schema change; server-local time is fine for v1 (workspace-tz naive).
 */
import { and, eq, exists, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { DEFAULT_DIGEST_HOUR } from '@flowtick/shared';
import type { Db } from '../client';
import { lists, memberships, notifications, tasks, users } from '../schema';
import { OPEN_STATUSES } from '../tasks/visibility';

export interface DigestCandidate {
  workspaceId: string;
  userId: string;
  digestHour: number;
  /** IANA zone from users.timezone; null when the user has never set one. */
  timezone: string | null;
}

export function digestHourFromPrefs(prefs: unknown): number {
  if (prefs && typeof prefs === 'object' && 'digestHour' in prefs) {
    const h = Number((prefs as { digestHour: unknown }).digestHour);
    if (Number.isInteger(h) && h >= 0 && h <= 23) return h;
  }
  return DEFAULT_DIGEST_HOUR;
}

export function digestRepo(db: Db) {
  return {
    /** Every membership with the user's configured digest hour. */
    async candidates(): Promise<DigestCandidate[]> {
      const rows = await db
        .select({
          workspaceId: memberships.workspaceId,
          userId: memberships.userId,
          prefs: users.prefs,
          timezone: users.timezone,
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        // don't keep emailing people who were removed from the workspace (RT-2)
        .where(isNull(memberships.removedAt));
      return rows.map((r) => ({
        workspaceId: r.workspaceId,
        userId: r.userId,
        digestHour: digestHourFromPrefs(r.prefs),
        // null => fall back to UTC at the call site (old behaviour) rather than
        // guessing a zone for someone who has never told us where they are.
        timezone: r.timezone,
      }));
    },

    /** Idempotency guard: one digest per user per workspace per day. */
    async hasDigestSince(workspaceId: string, userId: string, since: Date): Promise<boolean> {
      const rows = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.workspaceId, workspaceId),
            eq(notifications.userId, userId),
            eq(notifications.type, 'digest'),
            gte(notifications.createdAt, since),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    /** Due-today / overdue counts of open tasks the user can act on. */
    async taskCounts(
      workspaceId: string,
      userId: string,
      dayStart: Date,
      dayEnd: Date,
    ): Promise<{ dueToday: number; overdue: number }> {
      const ownList = exists(
        db
          .select({ one: sql`1` })
          .from(lists)
          .where(
            and(
              eq(lists.id, tasks.listId),
              eq(lists.workspaceId, workspaceId),
              eq(lists.ownerUserId, userId),
            ),
          ),
      );
      const mine = and(
        eq(tasks.workspaceId, workspaceId),
        isNull(tasks.deletedAt),
        inArray(tasks.status, [...OPEN_STATUSES]),
        isNotNull(tasks.dueAt),
        or(
          and(isNotNull(tasks.listId), ownList),
          and(isNotNull(tasks.projectId), eq(tasks.assigneeId, userId)),
        ),
      );
      // ISO strings + explicit casts: raw Date params do not serialize
      // through drizzle `sql` fragments on postgres.js.
      const startIso = dayStart.toISOString();
      const endIso = dayEnd.toISOString();
      const rows = await db
        .select({
          dueToday: sql<number>`count(*) filter (where ${tasks.dueAt} >= ${startIso}::timestamptz and ${tasks.dueAt} < ${endIso}::timestamptz)::int`,
          overdue: sql<number>`count(*) filter (where ${tasks.dueAt} < ${startIso}::timestamptz)::int`,
        })
        .from(tasks)
        .where(mine);
      return rows[0] ?? { dueToday: 0, overdue: 0 };
    },
  };
}
