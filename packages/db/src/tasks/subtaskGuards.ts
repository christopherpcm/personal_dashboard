import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../client';
import { tasks } from '../schema';
import { DomainError, notFound } from './errors';

/**
 * Validate a proposed parentTaskId for a child task. Enforces the two
 * subtask invariants: single-level nesting (the parent must not itself be a
 * child) and same-home (the parent must share the child's workspace + list/
 * project home). Throws a DomainError on any violation.
 */
export async function assertValidParent(
  db: Db,
  parentTaskId: string,
  child: { workspaceId: string; listId: string | null; projectId: string | null },
): Promise<void> {
  const rows = await db
    .select({
      workspaceId: tasks.workspaceId,
      listId: tasks.listId,
      projectId: tasks.projectId,
      parentTaskId: tasks.parentTaskId,
    })
    .from(tasks)
    .where(and(eq(tasks.id, parentTaskId), isNull(tasks.deletedAt)))
    .limit(1);
  const parent = rows[0];
  if (!parent) throw notFound('Parent task');
  if (parent.parentTaskId !== null) {
    throw new DomainError(400, 'invalid_request', 'A subtask cannot have its own subtasks');
  }
  if (
    parent.workspaceId !== child.workspaceId ||
    parent.listId !== child.listId ||
    parent.projectId !== child.projectId
  ) {
    throw new DomainError(
      400,
      'invalid_request',
      'A subtask must live in the same list/project as its parent',
    );
  }
}
