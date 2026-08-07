/**
 * Task visibility conditions (plan.md §4 ownership/visibility model):
 * - personal-list tasks are visible ONLY to the list owner,
 * - project tasks are visible to project members (+ global_admin),
 * enforced in SQL on every task query.
 */
import { and, eq, exists, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Role } from '@flowtick/shared';
import type { Db } from '../client';
import { lists, projectMembers, taskAssignees, tasks } from '../schema';

export interface TaskScope {
  workspaceId: string;
  userId: string;
  role: Role;
}

export const OPEN_STATUSES = ['open', 'in_progress', 'review'] as const;

/** Condition: the task's home is a personal list owned by the caller. */
export function inOwnListCond(db: Db, scope: TaskScope): SQL {
  const sub = db
    .select({ one: sql`1` })
    .from(lists)
    .where(
      and(
        eq(lists.id, tasks.listId),
        eq(lists.workspaceId, scope.workspaceId),
        eq(lists.ownerUserId, scope.userId),
      ),
    );
  return and(isNotNull(tasks.listId), exists(sub)) as SQL;
}

/** Condition: the task's home is a project the caller can see. */
export function inVisibleProjectCond(db: Db, scope: TaskScope): SQL {
  if (scope.role === 'global_admin') {
    return isNotNull(tasks.projectId) as SQL;
  }
  const sub = db
    .select({ one: sql`1` })
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, tasks.projectId),
        eq(projectMembers.workspaceId, scope.workspaceId),
        eq(projectMembers.userId, scope.userId),
      ),
    );
  return and(isNotNull(tasks.projectId), exists(sub)) as SQL;
}

/** Workspace + visibility guard for every task query. Includes trashed rows. */
export function visibleTasksCond(db: Db, scope: TaskScope): SQL {
  return and(
    eq(tasks.workspaceId, scope.workspaceId),
    or(inOwnListCond(db, scope), inVisibleProjectCond(db, scope)),
  ) as SQL;
}

/** Visible AND not soft-deleted. */
export function activeTasksCond(db: Db, scope: TaskScope): SQL {
  return and(visibleTasksCond(db, scope), isNull(tasks.deletedAt)) as SQL;
}

/** Visible, not deleted, and not closed (done/wontdo). */
export function openTasksCond(db: Db, scope: TaskScope): SQL {
  return and(activeTasksCond(db, scope), inArray(tasks.status, [...OPEN_STATUSES])) as SQL;
}

// ---------------------------------------------------------------------------
// Date-scoped personal views (Item D)
// ---------------------------------------------------------------------------

/**
 * Condition: the task's home is a project the caller can see AND the caller
 * is one of its assignees (primary or not). Project tasks in the date-scoped
 * personal views surface only when they are mine — a teammate's task in a
 * shared project stays out.
 */
export function inAssignedProjectCond(db: Db, scope: TaskScope): SQL {
  const sub = db
    .select({ one: sql`1` })
    .from(taskAssignees)
    .where(and(eq(taskAssignees.taskId, tasks.id), eq(taskAssignees.userId, scope.userId)));
  return and(inVisibleProjectCond(db, scope), exists(sub)) as SQL;
}

/**
 * NARROWER visibility for the date-scoped personal views (today / next7 /
 * range) and their matching sidebar counts: personal-list tasks unchanged
 * (owner-only), project tasks ONLY when `assignee_id = me`. This keeps
 * teammates' tasks in shared projects out of a caller's personal date views.
 * Every other query keeps the full `visibleTasksCond`.
 */
export function dateScopedVisibleCond(db: Db, scope: TaskScope): SQL {
  return and(
    eq(tasks.workspaceId, scope.workspaceId),
    or(inOwnListCond(db, scope), inAssignedProjectCond(db, scope)),
  ) as SQL;
}

/** Date-scoped visible AND not soft-deleted (for the `range` view). */
export function dateScopedActiveCond(db: Db, scope: TaskScope): SQL {
  return and(dateScopedVisibleCond(db, scope), isNull(tasks.deletedAt)) as SQL;
}

/** Date-scoped visible, not deleted, and open (for `today` / `next7`). */
export function dateScopedOpenCond(db: Db, scope: TaskScope): SQL {
  return and(dateScopedActiveCond(db, scope), inArray(tasks.status, [...OPEN_STATUSES])) as SQL;
}
