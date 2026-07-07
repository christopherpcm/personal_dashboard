/**
 * activity_log writer for task lifecycle events (plan.md §4/§9 — KPIs like
 * cycle time and throughput are computed from these rows later).
 */
import { activityLog } from '../schema';
import type { Db } from '../client';

export type TaskActivityAction =
  | 'created'
  | 'updated'
  | 'status_changed'
  | 'completed'
  | 'wontdo'
  | 'restarted'
  | 'deleted'
  | 'restored'
  | 'postponed'
  | 'moved'
  | 'occurrence_completed'
  | 'occurrence_skipped';

/** Accepts a Db or a transaction (both expose insert). */
type Insertable = Pick<Db, 'insert'>;

export async function logTaskActivity(
  db: Insertable,
  input: {
    workspaceId: string;
    taskId: string;
    actorId: string;
    action: TaskActivityAction;
    meta?: Record<string, unknown>;
  },
): Promise<void> {
  await db.insert(activityLog).values({
    workspaceId: input.workspaceId,
    entityType: 'task',
    entityId: input.taskId,
    actorId: input.actorId,
    action: input.action,
    meta: input.meta ?? {},
  });
}
