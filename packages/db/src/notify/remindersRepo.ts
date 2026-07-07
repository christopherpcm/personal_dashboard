/**
 * Reminder CRUD + dispatch support (plan.md §6.5).
 *
 * Visibility is the parent task's (enforced in the route layer via the same
 * loadVisibleTask guard as comments). `created_by` records the recipient:
 * whoever set the reminder gets the notification; the dispatcher falls back
 * to the personal-list owner for legacy rows.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../client';
import { lists, reminders, tasks } from '../schema';

export type ReminderRow = typeof reminders.$inferSelect;

export type RemindersRepo = ReturnType<typeof remindersRepo>;

export function remindersRepo(db: Db, workspaceId: string) {
  return {
    async forTask(taskId: string): Promise<ReminderRow[]> {
      return db
        .select()
        .from(reminders)
        .where(and(eq(reminders.taskId, taskId), eq(reminders.workspaceId, workspaceId)))
        .orderBy(asc(reminders.remindAt));
    },

    async create(values: {
      taskId: string;
      remindAt: Date;
      channel: 'inapp' | 'push';
      offsetMinutes?: number | null;
      createdBy: string;
    }): Promise<ReminderRow> {
      const rows = await db
        .insert(reminders)
        .values({ ...values, workspaceId })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('reminder insert returned no row');
      return row;
    },

    async byId(id: string): Promise<ReminderRow | null> {
      const rows = await db
        .select()
        .from(reminders)
        .where(and(eq(reminders.id, id), eq(reminders.workspaceId, workspaceId)))
        .limit(1);
      return rows[0] ?? null;
    },

    async delete(id: string): Promise<boolean> {
      const rows = await db
        .delete(reminders)
        .where(and(eq(reminders.id, id), eq(reminders.workspaceId, workspaceId)))
        .returning({ id: reminders.id });
      return rows.length > 0;
    },
  };
}

export interface ReminderDispatchTarget {
  reminder: ReminderRow;
  taskId: string;
  taskTitle: string;
  workspaceId: string;
  listId: string | null;
  projectId: string | null;
  recipientId: string;
}

/**
 * Resolve claimed reminders to dispatch targets (cross-workspace — this runs
 * in the background job, not a request). Reminders whose task was deleted or
 * whose recipient cannot be resolved are dropped (they stay claimed, so they
 * are never retried — a reminder for a deleted task is meaningless).
 */
export async function resolveReminderTargets(
  db: Db,
  claimed: ReminderRow[],
): Promise<ReminderDispatchTarget[]> {
  if (claimed.length === 0) return [];
  const taskIds = [...new Set(claimed.map((r) => r.taskId))];
  const rows = await db
    .select({ task: tasks, listOwnerId: lists.ownerUserId })
    .from(tasks)
    .leftJoin(lists, eq(tasks.listId, lists.id))
    .where(inArray(tasks.id, taskIds));
  const byId = new Map(rows.map((r) => [r.task.id, r]));

  const targets: ReminderDispatchTarget[] = [];
  for (const reminder of claimed) {
    const hit = byId.get(reminder.taskId);
    if (!hit || hit.task.deletedAt) continue;
    const recipientId = reminder.createdBy ?? hit.listOwnerId;
    if (!recipientId) continue;
    targets.push({
      reminder,
      taskId: hit.task.id,
      taskTitle: hit.task.title,
      workspaceId: reminder.workspaceId,
      listId: hit.task.listId,
      projectId: hit.task.projectId,
      recipientId,
    });
  }
  return targets;
}
