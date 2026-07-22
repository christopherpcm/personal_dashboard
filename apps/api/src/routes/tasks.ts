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
  createTaskInput,
  isValidTimeZone,
  occurrenceDateParam,
  parseTaskView,
  rangeViewInput,
  reorderInput,
  updateTaskInput,
} from '@flowtick/shared';
import {
  isDateScopedView,
  publishEvent,
  taskRepo,
  type TaskRepo,
  type TaskViewEntry,
} from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import type { AppDeps, AppEnv } from '../types';
import type { Context } from 'hono';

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

function tzOf(c: Context<AppEnv>): string {
  const tz = c.req.query('tz') ?? 'UTC';
  if (!isValidTimeZone(tz)) {
    throw new ApiError(400, 'invalid_request', `Unknown timezone: ${tz}`);
  }
  return tz;
}

type TaskJson = TaskViewEntry & {
  tagIds: string[];
  subtaskCount: number;
  subtaskDoneCount: number;
  subtasks: TaskViewEntry[];
};

async function decorate(
  repo: TaskRepo,
  rows: TaskViewEntry[],
  opts: { nestSubtasks?: boolean } = {},
): Promise<TaskJson[]> {
  // Date-scoped views (today/next7/range) come back FLAT: a dated subtask is its
  // own row, so we must NOT also nest it under its parent or it renders twice
  // (see TaskGroup). Counts still populate; only the nested array is suppressed.
  const nestSubtasks = opts.nestSubtasks ?? true;
  const ids = [...new Set(rows.map((r) => r.id))];
  const meta = await repo.meta(ids);
  return rows.map((r) => ({
    ...r,
    tagIds: meta.tagIds.get(r.id) ?? [],
    subtaskCount: meta.subtaskCount.get(r.id) ?? 0,
    subtaskDoneCount: meta.subtaskDoneCount.get(r.id) ?? 0,
    subtasks: nestSubtasks ? (meta.subtasks.get(r.id) ?? []) : [],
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
    return c.json({
      tasks: await decorate(repo, rows, { nestSubtasks: !isDateScopedView(parsed.kind) }),
    });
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

  // Subtasks are now first-class task rows (tasks.parentTaskId): create a task
  // with `parentTaskId` and it becomes a subtask; the old /subtasks and
  // /checklist CRUD endpoints were removed with that redesign.

  return app;
}
