/**
 * /v1/tasks — core task surface (plan.md §6.1 / §11):
 * views, CRUD, status transitions, trash/restore, recurrence occurrences,
 * batch ops, reorder, subtasks, checklist items, and sidebar counts.
 *
 * Every read/write goes through taskRepo, which enforces the §4 visibility
 * model in SQL (personal-list tasks owner-only; project tasks member-only).
 */
import { Hono } from 'hono';
import {
  batchTaskInput,
  can,
  createChecklistItemInput,
  createSubtaskInput,
  createTaskInput,
  isValidTimeZone,
  occurrenceDateParam,
  parseTaskView,
  rangeViewInput,
  reorderInput,
  updateChecklistItemInput,
  updateSubtaskInput,
  updateTaskInput,
} from '@flowtick/shared';
import {
  publishEvent,
  taskRepo,
  type ChecklistItemRow,
  type SubtaskRow,
  type TaskRepo,
  type TaskViewEntry,
} from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import type { AppDeps, AppEnv } from '../types';
import type { Context } from 'hono';
import { loadVisibleTask } from './projects/collab';
import { requireCan, taskResource } from './projects/context';

function repoFor(deps: Pick<AppDeps, 'db'>, c: Context<AppEnv>): TaskRepo {
  return taskRepo(deps.db, {
    workspaceId: c.get('workspaceId'),
    userId: c.get('user').id,
    role: c.get('role'),
  });
}

/** Personal-data gate (plan.md §5): row-level ownership is enforced in SQL. */
function assertCanManage(c: Context<AppEnv>): void {
  if (!can(c.get('role'), 'personal.manage', { isOwner: true })) {
    throw new ApiError(403, 'forbidden', 'Requires permission: personal.manage');
  }
}

/**
 * Authorize a subtask/checklist write on task :id by the SAME rule that gates
 * the task itself (plan.md §4/§5):
 *   - personal-list task  -> the list owner only (loadVisibleTask 404s others);
 *   - project task        -> `task.editInProject` (assignee | creator | lead |
 *                            global_admin); a non-member 404s, a member who is
 *                            none of those 403s.
 * Returns the loaded task so callers avoid a second lookup.
 */
async function assertCanEditTaskChildren(
  deps: Pick<AppDeps, 'db'>,
  c: Context<AppEnv>,
  taskId: string,
): Promise<void> {
  const { task, projectCtx } = await loadVisibleTask(deps, c, taskId);
  if (projectCtx) {
    requireCan(c, 'task.editInProject', taskResource(projectCtx, task, c.get('user').id));
  } else {
    assertCanManage(c);
  }
}

function tzOf(c: Context<AppEnv>): string {
  const tz = c.req.query('tz') ?? 'UTC';
  if (!isValidTimeZone(tz)) {
    throw new ApiError(400, 'invalid_request', `Unknown timezone: ${tz}`);
  }
  return tz;
}

type TaskJson = TaskViewEntry & {
  tagIds: string[];
  subtasks: SubtaskRow[];
  checklist: ChecklistItemRow[];
};

async function decorate(repo: TaskRepo, rows: TaskViewEntry[]): Promise<TaskJson[]> {
  const ids = [...new Set(rows.map((r) => r.id))];
  const meta = await repo.meta(ids);
  return rows.map((r) => ({
    ...r,
    tagIds: meta.tagIds.get(r.id) ?? [],
    subtasks: meta.subtasks.get(r.id) ?? [],
    checklist: meta.checklist.get(r.id) ?? [],
  }));
}

async function decorateOne(repo: TaskRepo, row: TaskViewEntry): Promise<TaskJson> {
  const [decorated] = await decorate(repo, [row]);
  if (!decorated) throw new Error('decorate returned no row');
  return decorated;
}

export function taskRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const publishTask = (c: Context<AppEnv>, type: 'created' | 'updated' | 'deleted', id: string) =>
    publishEvent(deps.sql, c.get('workspaceId'), {
      type: `task.${type}`,
      entity: 'task',
      entityId: id,
    });

  // GET /v1/tasks?view=…&tz=… — all smart-list / list / tag / filter views.
  // The calendar/timeline `range` view additionally requires from & to.
  app.get('/tasks', async (c) => {
    const parsed = parseTaskView(c.req.query('view'));
    if (!parsed) {
      throw new ApiError(400, 'invalid_request', `Unknown view: ${c.req.query('view')}`);
    }
    const opts: { tz: string; from?: Date; to?: Date } = { tz: tzOf(c) };
    if (parsed.kind === 'range') {
      const range = rangeViewInput.safeParse({ from: c.req.query('from'), to: c.req.query('to') });
      if (!range.success) {
        throw new ApiError(400, 'invalid_request', 'range view requires valid from & to');
      }
      opts.from = new Date(range.data.from);
      opts.to = new Date(range.data.to);
    }
    const repo = repoFor(deps, c);
    const rows = await repo.view(parsed, opts);
    return c.json({ tasks: await decorate(repo, rows) });
  });

  // GET /v1/sidebar/counts — Today / Next 7 / Inbox / per-list/-project/-tag
  app.get('/sidebar/counts', async (c) => {
    const repo = repoFor(deps, c);
    return c.json({ counts: await repo.sidebarCounts({ tz: tzOf(c) }) });
  });

  // POST /v1/tasks
  app.post('/tasks', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, createTaskInput);
    const repo = repoFor(deps, c);
    const task = await repo.create(input);
    await publishTask(c, 'created', task.id);
    return c.json({ task: await decorateOne(repo, task) }, 201);
  });

  // POST /v1/tasks/batch — bulk edit / postpone / move
  app.post('/tasks/batch', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, batchTaskInput);
    const repo = repoFor(deps, c);
    const ids = await repo.batch(input, { tz: tzOf(c) });
    for (const id of ids) await publishTask(c, 'updated', id);
    return c.json({ ids });
  });

  // GET /v1/tasks/:id
  app.get('/tasks/:id', async (c) => {
    const repo = repoFor(deps, c);
    const task = await repo.byId(c.req.param('id'));
    if (!task) throw new ApiError(404, 'not_found', 'Task not found');
    return c.json({ task: await decorateOne(repo, task) });
  });

  // PATCH /v1/tasks/:id
  app.patch('/tasks/:id', async (c) => {
    assertCanManage(c);
    const patch = await parseBody(c, updateTaskInput);
    const repo = repoFor(deps, c);
    const task = await repo.update(c.req.param('id'), patch);
    await publishTask(c, 'updated', task.id);
    return c.json({ task: await decorateOne(repo, task) });
  });

  // DELETE /v1/tasks/:id — soft delete -> Trash
  app.delete('/tasks/:id', async (c) => {
    assertCanManage(c);
    const repo = repoFor(deps, c);
    const task = await repo.softDelete(c.req.param('id'));
    await publishTask(c, 'deleted', task.id);
    return c.json({ task });
  });

  // POST /v1/tasks/:id/restore — back out of the Trash
  app.post('/tasks/:id/restore', async (c) => {
    assertCanManage(c);
    const repo = repoFor(deps, c);
    const task = await repo.restore(c.req.param('id'));
    await publishTask(c, 'updated', task.id);
    return c.json({ task });
  });

  // Status transitions ------------------------------------------------------

  app.post('/tasks/:id/complete', async (c) => {
    assertCanManage(c);
    const repo = repoFor(deps, c);
    const task = await repo.complete(c.req.param('id'));
    await publishTask(c, 'updated', task.id);
    return c.json({ task });
  });

  app.post('/tasks/:id/wontdo', async (c) => {
    assertCanManage(c);
    const repo = repoFor(deps, c);
    const task = await repo.wontdo(c.req.param('id'));
    await publishTask(c, 'updated', task.id);
    return c.json({ task });
  });

  app.post('/tasks/:id/restart', async (c) => {
    assertCanManage(c);
    const repo = repoFor(deps, c);
    const task = await repo.restart(c.req.param('id'));
    await publishTask(c, 'updated', task.id);
    return c.json({ task });
  });

  // Recurrence occurrences (plan.md §6.1) -----------------------------------

  const occurrenceRoute =
    (mode: 'completed' | 'skipped') =>
    async (c: Context<AppEnv, '/tasks/:id/occurrences/:date/complete'>) => {
      assertCanManage(c);
      const date = occurrenceDateParam.safeParse(c.req.param('date'));
      if (!date.success) {
        throw new ApiError(400, 'invalid_request', 'Occurrence date must be YYYY-MM-DD');
      }
      const repo = repoFor(deps, c);
      const task = await repo.actOnOccurrence(c.req.param('id'), date.data, mode);
      await publishTask(c, 'updated', task.id);
      return c.json({ task });
    };

  app.post('/tasks/:id/occurrences/:date/complete', occurrenceRoute('completed'));
  app.post('/tasks/:id/occurrences/:date/skip', occurrenceRoute('skipped'));

  // Reorder (midpoint insertion, plan.md §4) --------------------------------

  app.post('/tasks/:id/reorder', async (c) => {
    assertCanManage(c);
    const input = await parseBody(c, reorderInput);
    const repo = repoFor(deps, c);
    const task = await repo.reorder(c.req.param('id'), input);
    await publishTask(c, 'updated', task.id);
    return c.json({ task });
  });

  // Subtasks ----------------------------------------------------------------

  app.post('/tasks/:id/subtasks', async (c) => {
    await assertCanEditTaskChildren(deps, c, c.req.param('id'));
    const input = await parseBody(c, createSubtaskInput);
    const repo = repoFor(deps, c);
    const subtask = await repo.createSubtask(c.req.param('id'), input);
    await publishTask(c, 'updated', c.req.param('id'));
    return c.json({ subtask }, 201);
  });

  app.patch('/tasks/:id/subtasks/:subtaskId', async (c) => {
    await assertCanEditTaskChildren(deps, c, c.req.param('id'));
    const patch = await parseBody(c, updateSubtaskInput);
    const repo = repoFor(deps, c);
    const subtask = await repo.updateSubtask(c.req.param('id'), c.req.param('subtaskId'), patch);
    await publishTask(c, 'updated', c.req.param('id'));
    return c.json({ subtask });
  });

  app.delete('/tasks/:id/subtasks/:subtaskId', async (c) => {
    await assertCanEditTaskChildren(deps, c, c.req.param('id'));
    const repo = repoFor(deps, c);
    await repo.deleteSubtask(c.req.param('id'), c.req.param('subtaskId'));
    await publishTask(c, 'updated', c.req.param('id'));
    return c.body(null, 204);
  });

  // Checklist items ----------------------------------------------------------

  app.post('/tasks/:id/checklist', async (c) => {
    await assertCanEditTaskChildren(deps, c, c.req.param('id'));
    const input = await parseBody(c, createChecklistItemInput);
    const repo = repoFor(deps, c);
    const item = await repo.createChecklistItem(c.req.param('id'), input.text);
    await publishTask(c, 'updated', c.req.param('id'));
    return c.json({ item }, 201);
  });

  app.patch('/tasks/:id/checklist/:itemId', async (c) => {
    await assertCanEditTaskChildren(deps, c, c.req.param('id'));
    const patch = await parseBody(c, updateChecklistItemInput);
    const repo = repoFor(deps, c);
    const item = await repo.updateChecklistItem(c.req.param('id'), c.req.param('itemId'), patch);
    await publishTask(c, 'updated', c.req.param('id'));
    return c.json({ item });
  });

  app.delete('/tasks/:id/checklist/:itemId', async (c) => {
    await assertCanEditTaskChildren(deps, c, c.req.param('id'));
    const repo = repoFor(deps, c);
    await repo.deleteChecklistItem(c.req.param('id'), c.req.param('itemId'));
    await publishTask(c, 'updated', c.req.param('id'));
    return c.body(null, 204);
  });

  return app;
}
