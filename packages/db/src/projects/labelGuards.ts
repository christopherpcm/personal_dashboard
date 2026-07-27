import { eq } from 'drizzle-orm';
import type { Db } from '../client';
import { projectLabels } from '../schema';
import { DomainError, notFound } from '../tasks/errors';

/**
 * Validate a proposed projectLabelId for a project task. Enforces the
 * same-project invariant: a task's label must belong to the task's project.
 * Mirrors `assertValidParent` (tasks/subtaskGuards.ts): missing label -> 404,
 * wrong project -> 400 invalid_request.
 */
export async function assertValidProjectLabel(
  db: Db,
  labelId: string,
  projectId: string,
): Promise<void> {
  const rows = await db
    .select({ projectId: projectLabels.projectId })
    .from(projectLabels)
    .where(eq(projectLabels.id, labelId))
    .limit(1);
  const label = rows[0];
  if (!label) throw notFound('Project label');
  if (label.projectId !== projectId) {
    throw new DomainError(400, 'invalid_request', 'That label belongs to a different project');
  }
}
