/**
 * Reminder CRUD nested under tasks (plan.md §6.5 / §11):
 *   GET    /v1/tasks/:id/reminders
 *   POST   /v1/tasks/:id/reminders     (absolute remindAt OR minutesBefore)
 *   DELETE /v1/reminders/:id
 *
 * Visibility follows the parent task (same loadVisibleTask guard as
 * comments). `created_by` = the caller = the reminder's recipient.
 */
import { Hono } from 'hono';
import { createReminderInput, type ReminderDto } from '@flowtick/shared';
import { publishEvent, remindersRepo, type ReminderRow } from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import { assertUuid } from '../projects/context';
import { loadVisibleTask } from '../projects/collab';
import type { AppDeps, AppEnv } from '../../types';

function toDto(row: ReminderRow): ReminderDto {
  return {
    id: row.id,
    taskId: row.taskId,
    remindAt: row.remindAt.toISOString(),
    channel: row.channel,
    offsetMinutes: row.offsetMinutes,
    dispatchedAt: row.dispatchedAt ? row.dispatchedAt.toISOString() : null,
  };
}

export function reminderRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/tasks/:id/reminders
  app.get('/tasks/:id/reminders', async (c) => {
    const { task } = await loadVisibleTask(deps, c, c.req.param('id'));
    const rows = await remindersRepo(deps.db, c.get('workspaceId')).forTask(task.id);
    return c.json({ reminders: rows.map(toDto) });
  });

  // POST /v1/tasks/:id/reminders
  app.post('/tasks/:id/reminders', async (c) => {
    const { task } = await loadVisibleTask(deps, c, c.req.param('id'));
    const input = await parseBody(c, createReminderInput);

    let remindAt: Date;
    let offsetMinutes: number | null = null;
    if (input.remindAt !== undefined) {
      remindAt = new Date(input.remindAt);
    } else {
      // minutesBefore is guaranteed by the schema refine
      if (!task.dueAt) {
        throw new ApiError(
          400,
          'invalid_request',
          'Task has no due date — set one or use an absolute remindAt',
        );
      }
      offsetMinutes = input.minutesBefore ?? 0;
      remindAt = new Date(task.dueAt.getTime() - offsetMinutes * 60_000);
    }

    const reminder = await remindersRepo(deps.db, c.get('workspaceId')).create({
      taskId: task.id,
      remindAt,
      channel: input.channel,
      offsetMinutes,
      createdBy: c.get('user').id,
    });
    // Reminders ride the parent task's SSE invalidation (no own entity type).
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'task.updated',
      entity: 'task',
      entityId: task.id,
    });
    return c.json({ reminder: toDto(reminder) }, 201);
  });

  // DELETE /v1/reminders/:id
  app.delete('/reminders/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'Reminder');
    const repo = remindersRepo(deps.db, c.get('workspaceId'));
    const reminder = await repo.byId(id);
    if (!reminder) throw new ApiError(404, 'not_found', 'Reminder not found');
    // A reminder on an invisible task is indistinguishable from absent.
    const { task } = await loadVisibleTask(deps, c, reminder.taskId);
    await repo.delete(id);
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'task.updated',
      entity: 'task',
      entityId: task.id,
    });
    return c.body(null, 204);
  });

  return app;
}
