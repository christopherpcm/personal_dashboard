/**
 * Workspace-scoped query layer (plan.md §5.4).
 *
 * ALL data access from request handlers goes through `scopedDb(db, workspaceId, userId?)`.
 * Every query it exposes injects `workspace_id = $ws`; personal-entity queries
 * additionally inject `owner_user_id = $user`. Handlers never build raw,
 * workspace-less queries (ESLint blocks importing the raw client in apps/).
 */
import { and, asc, eq, isNull, type SQL } from 'drizzle-orm';
import type { Role } from '@flowtick/shared';
import type { Db } from './client';
import { invites, lists, memberships, tasks, users, workspaces } from './schema';

export type ScopedDb = ReturnType<typeof scopedDb>;

export function scopedDb(db: Db, workspaceId: string, userId?: string) {
  function requireUser(): string {
    if (!userId) {
      throw new Error('scopedDb: userId is required for personal-entity queries');
    }
    return userId;
  }

  /** workspace guard for a tenant-scoped table column. */
  const ws = (column: typeof lists.workspaceId | typeof tasks.workspaceId): SQL =>
    eq(column, workspaceId);

  return {
    workspaceId,
    userId,

    workspace: {
      async get() {
        const rows = await db
          .select()
          .from(workspaces)
          .where(eq(workspaces.id, workspaceId))
          .limit(1);
        return rows[0] ?? null;
      },
    },

    // ------------------------------------------------------------------
    // Personal entities: workspace AND owner scoped — other users' rows
    // are invisible even inside the same workspace (plan.md §4).
    // ------------------------------------------------------------------
    lists: {
      async all() {
        return db
          .select()
          .from(lists)
          .where(
            and(
              ws(lists.workspaceId),
              eq(lists.ownerUserId, requireUser()),
              isNull(lists.deletedAt),
            ),
          )
          .orderBy(asc(lists.sortOrder), asc(lists.createdAt));
      },
      async byId(id: string) {
        const rows = await db
          .select()
          .from(lists)
          .where(
            and(
              eq(lists.id, id),
              ws(lists.workspaceId),
              eq(lists.ownerUserId, requireUser()),
              isNull(lists.deletedAt),
            ),
          )
          .limit(1);
        return rows[0] ?? null;
      },
      async create(values: {
        name: string;
        color?: string;
        emoji?: string;
        folderId?: string;
        isInbox?: boolean;
        sortOrder?: number;
      }) {
        const rows = await db
          .insert(lists)
          .values({
            ...values,
            // scoping columns are forced here — never taken from the caller
            workspaceId,
            ownerUserId: requireUser(),
          })
          .returning();
        const row = rows[0];
        if (!row) throw new Error('insert returned no row');
        return row;
      },
    },

    tasks: {
      /** Personal tasks in one of the owner's lists (Phase 1 minimal surface). */
      async inList(listId: string) {
        return db
          .select({ task: tasks })
          .from(tasks)
          .innerJoin(lists, eq(tasks.listId, lists.id))
          .where(
            and(
              eq(tasks.listId, listId),
              ws(tasks.workspaceId),
              eq(lists.ownerUserId, requireUser()),
              isNull(tasks.deletedAt),
            ),
          )
          .orderBy(asc(tasks.sortOrder))
          .then((rows) => rows.map((r) => r.task));
      },
    },

    // ------------------------------------------------------------------
    // Team/tenant entities: workspace scoped.
    // ------------------------------------------------------------------
    members: {
      async all() {
        return db
          .select({
            userId: memberships.userId,
            role: memberships.role,
            joinedAt: memberships.joinedAt,
            email: users.email,
            displayName: users.displayName,
          })
          .from(memberships)
          .innerJoin(users, eq(memberships.userId, users.id))
          .where(and(eq(memberships.workspaceId, workspaceId), isNull(memberships.removedAt)))
          .orderBy(asc(memberships.joinedAt));
      },
      async byUserId(uid: string) {
        const rows = await db
          .select()
          .from(memberships)
          .where(
            and(
              eq(memberships.workspaceId, workspaceId),
              eq(memberships.userId, uid),
              isNull(memberships.removedAt),
            ),
          )
          .limit(1);
        return rows[0] ?? null;
      },
      async countByRole(role: Role) {
        const rows = await db
          .select({ userId: memberships.userId })
          .from(memberships)
          .where(
            and(
              eq(memberships.workspaceId, workspaceId),
              eq(memberships.role, role),
              isNull(memberships.removedAt),
            ),
          );
        return rows.length;
      },
      async updateRole(uid: string, role: Role) {
        const rows = await db
          .update(memberships)
          .set({ role })
          .where(
            and(
              eq(memberships.workspaceId, workspaceId),
              eq(memberships.userId, uid),
              isNull(memberships.removedAt),
            ),
          )
          .returning();
        return rows[0] ?? null;
      },
    },

    invites: {
      async open() {
        return db
          .select()
          .from(invites)
          .where(and(eq(invites.workspaceId, workspaceId), isNull(invites.acceptedAt)))
          .orderBy(asc(invites.createdAt));
      },
      async openByEmail(email: string) {
        const rows = await db
          .select()
          .from(invites)
          .where(
            and(
              eq(invites.workspaceId, workspaceId),
              eq(invites.email, email),
              isNull(invites.acceptedAt),
            ),
          )
          .limit(1);
        return rows[0] ?? null;
      },
      async create(values: { email: string; role: Role; invitedBy: string }) {
        const rows = await db
          .insert(invites)
          .values({ ...values, workspaceId })
          .onConflictDoNothing()
          .returning();
        return rows[0] ?? null; // null => an open invite already exists
      },
    },
  };
}
