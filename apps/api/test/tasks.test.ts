/**
 * Phase-2 task surface integration tests (plan.md §12): CRUD + every view
 * filter, personal privacy on tasks, project visibility, batch ops, reorder
 * with midpoint + rebalance, sidebar counts, subtasks/checklist, activity log.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

const dayKey = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);
const at9 = (offsetDays: number) => `${dayKey(offsetDays)}T09:00:00.000Z`;

describe.skipIf(!dbUrl)('tasks (integration)', () => {
  let server: RunningServer;
  let base: string;
  let tokenA: string;
  let tokenB: string; // same workspace, plain member
  let ws: string;
  let inboxId: string;
  let workListId: string;

  const taskIds = (res: { body: { tasks: { id: string }[] } }) =>
    res.body.tasks.map((t: { id: string }) => t.id);

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    tokenA = await devLogin(base, 'tasks-a@flowtick.dev', 'Tasks A');
    tokenB = await devLogin(base, 'tasks-b@flowtick.dev', 'Tasks B');
    ws = await createWorkspaceViaApi(base, tokenA, 'Tasks WS');

    // B joins A's workspace as a member (invite side effect on next request)
    await api(base, tokenA, 'POST', `/v1/workspaces/${ws}/invites`, {
      workspaceId: ws,
      body: { email: 'tasks-b@flowtick.dev', role: 'member' },
    });
    await api(base, tokenB, 'GET', '/v1/workspaces');

    const lists = await api(base, tokenA, 'GET', '/v1/lists', { workspaceId: ws });
    inboxId = lists.body.lists.find((l: { isInbox: boolean }) => l.isInbox).id;
    const created = await api(base, tokenA, 'POST', '/v1/lists', {
      workspaceId: ws,
      body: { name: 'Work', color: '#6366F1' },
    });
    workListId = created.body.list.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  it('creates a task defaulting to the Inbox and logs activity', async () => {
    const res = await api(base, tokenA, 'POST', '/v1/tasks', {
      workspaceId: ws,
      body: { title: 'First task' },
    });
    expect(res.status).toBe(201);
    expect(res.body.task.listId).toBe(inboxId);
    expect(res.body.task.status).toBe('open');
    expect(res.body.task.tagIds).toEqual([]);
    expect(res.body.task.subtasks).toEqual([]);

    const rows = await server.deps
      .sql`select action from activity_log where entity_id = ${res.body.task.id}::uuid`;
    expect(rows.map((r) => r.action)).toContain('created');
  });

  it('validates input (empty title, both homes) -> 400', async () => {
    const empty = await api(base, tokenA, 'POST', '/v1/tasks', {
      workspaceId: ws,
      body: { title: '   ' },
    });
    expect(empty.status).toBe(400);
    const both = await api(base, tokenA, 'POST', '/v1/tasks', {
      workspaceId: ws,
      body: { title: 'x', listId: inboxId, projectId: '00000000-0000-4000-8000-000000000000' },
    });
    expect(both.status).toBe(400);
  });

  it('rejects an unknown ?view= -> 400', async () => {
    const res = await api(base, tokenA, 'GET', '/v1/tasks?view=bogus', { workspaceId: ws });
    expect(res.status).toBe(400);
  });

  describe('view filters', () => {
    let overdueId: string;
    let todayId: string;
    let laterId: string;
    let noDateId: string;
    let taggedId: string;
    let tagId: string;

    beforeAll(async () => {
      const mk = async (body: Record<string, unknown>) => {
        const res = await api(base, tokenA, 'POST', '/v1/tasks', { workspaceId: ws, body });
        expect(res.status).toBe(201);
        return res.body.task.id as string;
      };
      overdueId = await mk({ title: 'overdue', listId: workListId, dueAt: at9(-2) });
      todayId = await mk({ title: 'due today', listId: workListId, dueAt: at9(0) });
      laterId = await mk({ title: 'due +3d', listId: workListId, dueAt: at9(3) });
      noDateId = await mk({ title: 'no date', listId: workListId });

      const tag = await api(base, tokenA, 'POST', '/v1/tags', {
        workspaceId: ws,
        body: { name: 'finance' },
      });
      tagId = tag.body.tag.id;
      taggedId = await mk({ title: 'tagged', listId: workListId, tagIds: [tagId] });
    });

    it('today includes overdue + due-today, excludes later/no-date', async () => {
      const res = await api(base, tokenA, 'GET', '/v1/tasks?view=today&tz=UTC', {
        workspaceId: ws,
      });
      const ids = taskIds(res);
      expect(ids).toContain(overdueId);
      expect(ids).toContain(todayId);
      expect(ids).not.toContain(laterId);
      expect(ids).not.toContain(noDateId);
    });

    it('next7 includes +3d, excludes no-date', async () => {
      const res = await api(base, tokenA, 'GET', '/v1/tasks?view=next7&tz=UTC', {
        workspaceId: ws,
      });
      const ids = taskIds(res);
      expect(ids).toContain(laterId);
      expect(ids).toContain(overdueId);
      expect(ids).not.toContain(noDateId);
    });

    it('list view returns only that list; someone else list -> 404', async () => {
      const res = await api(base, tokenA, 'GET', `/v1/tasks?view=list:${workListId}`, {
        workspaceId: ws,
      });
      expect(taskIds(res)).toEqual(
        expect.arrayContaining([overdueId, todayId, laterId, noDateId, taggedId]),
      );
      const other = await api(base, tokenB, 'GET', `/v1/tasks?view=list:${workListId}`, {
        workspaceId: ws,
      });
      expect(other.status).toBe(404);
    });

    it('tag view returns tagged tasks; tags embedded on task JSON', async () => {
      const res = await api(base, tokenA, 'GET', `/v1/tasks?view=tag:${tagId}`, {
        workspaceId: ws,
      });
      expect(taskIds(res)).toEqual([taggedId]);
      expect(res.body.tasks[0].tagIds).toEqual([tagId]);
    });

    it('inbox view shows only inbox tasks', async () => {
      const res = await api(base, tokenA, 'GET', '/v1/tasks?view=inbox', { workspaceId: ws });
      const ids = taskIds(res);
      expect(ids).not.toContain(overdueId);
    });

    it('completed / wontdo / trash views track status transitions', async () => {
      const done = await api(base, tokenA, 'POST', `/v1/tasks/${noDateId}/complete`, {
        workspaceId: ws,
      });
      expect(done.status).toBe(200);
      expect(done.body.task.status).toBe('done');
      expect(done.body.task.completedAt).not.toBeNull();

      const wd = await api(base, tokenA, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'not doing this', listId: workListId },
      });
      await api(base, tokenA, 'POST', `/v1/tasks/${wd.body.task.id}/wontdo`, { workspaceId: ws });

      const completed = await api(base, tokenA, 'GET', '/v1/tasks?view=completed', {
        workspaceId: ws,
      });
      expect(taskIds(completed)).toContain(noDateId);
      expect(taskIds(completed)).not.toContain(wd.body.task.id);

      const wontdo = await api(base, tokenA, 'GET', '/v1/tasks?view=wontdo', { workspaceId: ws });
      expect(taskIds(wontdo)).toContain(wd.body.task.id);

      // restart -> open again
      const restarted = await api(base, tokenA, 'POST', `/v1/tasks/${noDateId}/restart`, {
        workspaceId: ws,
      });
      expect(restarted.body.task.status).toBe('open');
      expect(restarted.body.task.completedAt).toBeNull();

      // soft delete -> trash; restore -> back
      const del = await api(base, tokenA, 'DELETE', `/v1/tasks/${wd.body.task.id}`, {
        workspaceId: ws,
      });
      expect(del.status).toBe(200);
      const trash = await api(base, tokenA, 'GET', '/v1/tasks?view=trash', { workspaceId: ws });
      expect(taskIds(trash)).toContain(wd.body.task.id);
      const all = await api(base, tokenA, 'GET', '/v1/tasks?view=all', { workspaceId: ws });
      expect(taskIds(all)).not.toContain(wd.body.task.id);

      const restored = await api(base, tokenA, 'POST', `/v1/tasks/${wd.body.task.id}/restore`, {
        workspaceId: ws,
      });
      expect(restored.status).toBe(200);
      const trashAfter = await api(base, tokenA, 'GET', '/v1/tasks?view=trash', {
        workspaceId: ws,
      });
      expect(taskIds(trashAfter)).not.toContain(wd.body.task.id);
    });

    it('status transitions write activity_log rows (KPIs read these)', async () => {
      const created = await api(base, tokenA, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'activity probe', listId: workListId },
      });
      const id = created.body.task.id as string;
      await api(base, tokenA, 'POST', `/v1/tasks/${id}/complete`, { workspaceId: ws });
      await api(base, tokenA, 'POST', `/v1/tasks/${id}/restart`, { workspaceId: ws });
      await api(base, tokenA, 'PATCH', `/v1/tasks/${id}`, {
        workspaceId: ws,
        body: { status: 'in_progress' },
      });
      const rows = await server.deps
        .sql`select action, meta from activity_log where entity_id = ${id}::uuid order by created_at`;
      const actions = rows.map((r) => r.action);
      expect(actions).toEqual(['created', 'completed', 'restarted', 'status_changed']);
    });
  });

  describe('range view (calendar/timeline)', () => {
    let inRangeId: string;
    let outRangeId: string;
    let recurringId: string;
    const from = `${dayKey(0)}T00:00:00.000Z`;
    const to = `${dayKey(6)}T23:59:59.000Z`;

    beforeAll(async () => {
      const mk = async (body: Record<string, unknown>) => {
        const res = await api(base, tokenA, 'POST', '/v1/tasks', { workspaceId: ws, body });
        expect(res.status).toBe(201);
        return res.body.task.id as string;
      };
      inRangeId = await mk({ title: 'range in', listId: workListId, dueAt: at9(2) });
      outRangeId = await mk({ title: 'range out', listId: workListId, dueAt: at9(30) });
      recurringId = await mk({
        title: 'range daily',
        listId: workListId,
        dueAt: at9(0),
        recurrenceRrule: 'FREQ=DAILY',
      });
    });

    it('returns non-recurring tasks inside the window and excludes those outside', async () => {
      const res = await api(
        base,
        tokenA,
        'GET',
        `/v1/tasks?view=range&tz=UTC&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { workspaceId: ws },
      );
      expect(res.status).toBe(200);
      const ids = taskIds(res);
      expect(ids).toContain(inRangeId);
      expect(ids).not.toContain(outRangeId);
    });

    it('expands a daily recurring task to one entry per in-window occurrence', async () => {
      const res = await api(
        base,
        tokenA,
        'GET',
        `/v1/tasks?view=range&tz=UTC&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { workspaceId: ws },
      );
      const occurrences = res.body.tasks.filter(
        (t: { id: string }) => t.id === recurringId,
      );
      // today..+6 inclusive = 7 daily occurrences
      expect(occurrences).toHaveLength(7);
      for (const occ of occurrences) {
        expect(occ.occurrenceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      const dates = new Set(occurrences.map((o: { occurrenceDate: string }) => o.occurrenceDate));
      expect(dates.size).toBe(7);
    });

    it('rejects a range view without from/to -> 400', async () => {
      const res = await api(base, tokenA, 'GET', '/v1/tasks?view=range&tz=UTC', {
        workspaceId: ws,
      });
      expect(res.status).toBe(400);
    });
  });

  describe('personal privacy (mandatory)', () => {
    let secretId: string;

    beforeAll(async () => {
      const res = await api(base, tokenA, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'A private task', listId: workListId, dueAt: at9(0) },
      });
      secretId = res.body.task.id;
    });

    it('user B in the same workspace sees ZERO of A tasks in every view', async () => {
      for (const view of ['all', 'today', 'next7', 'completed', 'trash']) {
        const res = await api(base, tokenB, 'GET', `/v1/tasks?view=${view}&tz=UTC`, {
          workspaceId: ws,
        });
        expect(res.status, view).toBe(200);
        expect(taskIds(res), view).toHaveLength(0);
      }
    });

    it('direct reads/writes by B are indistinguishable from nonexistent (404)', async () => {
      const read = await api(base, tokenB, 'GET', `/v1/tasks/${secretId}`, { workspaceId: ws });
      expect(read.status).toBe(404);
      const patch = await api(base, tokenB, 'PATCH', `/v1/tasks/${secretId}`, {
        workspaceId: ws,
        body: { title: 'hijacked' },
      });
      expect(patch.status).toBe(404);
      const complete = await api(base, tokenB, 'POST', `/v1/tasks/${secretId}/complete`, {
        workspaceId: ws,
      });
      expect(complete.status).toBe(404);
      const del = await api(base, tokenB, 'DELETE', `/v1/tasks/${secretId}`, { workspaceId: ws });
      expect(del.status).toBe(404);
      const sub = await api(base, tokenB, 'POST', `/v1/tasks/${secretId}/subtasks`, {
        workspaceId: ws,
        body: { title: 'sneaky subtask' },
      });
      expect(sub.status).toBe(404);
      const reorder = await api(base, tokenB, 'POST', `/v1/tasks/${secretId}/reorder`, {
        workspaceId: ws,
        body: { afterId: secretId },
      });
      expect(reorder.status).toBe(404);

      // B cannot create INTO A's list either
      const inject = await api(base, tokenB, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'smuggle', listId: workListId },
      });
      expect(inject.status).toBe(404);

      // and the task is untouched
      const still = await api(base, tokenA, 'GET', `/v1/tasks/${secretId}`, { workspaceId: ws });
      expect(still.body.task.title).toBe('A private task');
    });
  });

  describe('project visibility', () => {
    let projectId: string;
    let projectTaskId: string;
    let tokenC: string; // member of workspace, NOT of the project
    let tokenD: string; // project member, SECONDARY (non-primary) assignee
    let userDId: string;

    beforeAll(async () => {
      tokenC = await devLogin(base, 'tasks-c@flowtick.dev', 'Tasks C');
      await api(base, tokenA, 'POST', `/v1/workspaces/${ws}/invites`, {
        workspaceId: ws,
        body: { email: 'tasks-c@flowtick.dev', role: 'member' },
      });
      await api(base, tokenC, 'GET', '/v1/workspaces');

      tokenD = await devLogin(base, 'tasks-d@flowtick.dev', 'Tasks D');
      await api(base, tokenA, 'POST', `/v1/workspaces/${ws}/invites`, {
        workspaceId: ws,
        body: { email: 'tasks-d@flowtick.dev', role: 'member' },
      });
      await api(base, tokenD, 'GET', '/v1/workspaces');
      const meD = await api(base, tokenD, 'GET', '/v1/me');
      userDId = meD.body.user.id as string;

      // Seed a project + membership directly (project routes are another wave)
      const rows = await server.deps
        .sql`insert into projects (workspace_id, name, key) values (${ws}::uuid, 'Web', 'WEB') returning id`;
      projectId = rows[0]!.id as string;
      const meB = await api(base, tokenB, 'GET', '/v1/me');
      await server.deps
        .sql`insert into project_members (project_id, user_id, workspace_id) values (${projectId}::uuid, ${meB.body.user.id}, ${ws}::uuid)`;

      // B (project member) creates a project task assigned to themselves
      const created = await api(base, tokenB, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'project task', projectId },
      });
      expect(created.status).toBe(201);
      projectTaskId = created.body.task.id;
      await server.deps
        .sql`update tasks set assignee_id = ${meB.body.user.id} where id = ${projectTaskId}::uuid`;
      // Keep the task_assignees invariant (primary assignee is also a member
      // of the full assignee set) since this bypasses the repo layer.
      await server.deps
        .sql`insert into task_assignees (task_id, user_id, workspace_id) values (${projectTaskId}::uuid, ${meB.body.user.id}, ${ws}::uuid)`;

      // D is a SECONDARY (non-primary) assignee: project member, added to
      // task_assignees, but assignee_id (primary) stays B's. Exercises the
      // "any assignee, not just primary" visibility change.
      await server.deps
        .sql`insert into project_members (project_id, user_id, workspace_id) values (${projectId}::uuid, ${userDId}, ${ws}::uuid)`;
      await server.deps
        .sql`insert into task_assignees (task_id, user_id, workspace_id) values (${projectTaskId}::uuid, ${userDId}, ${ws}::uuid)`;
    });

    it('project members and global_admin see project tasks; non-members do not', async () => {
      const asB = await api(base, tokenB, 'GET', '/v1/tasks?view=all', { workspaceId: ws });
      expect(taskIds(asB)).toContain(projectTaskId);
      const asAdmin = await api(base, tokenA, 'GET', '/v1/tasks?view=all', { workspaceId: ws });
      expect(taskIds(asAdmin)).toContain(projectTaskId);
      const asC = await api(base, tokenC, 'GET', '/v1/tasks?view=all', { workspaceId: ws });
      expect(taskIds(asC)).not.toContain(projectTaskId);
      const direct = await api(base, tokenC, 'GET', `/v1/tasks/${projectTaskId}`, {
        workspaceId: ws,
      });
      expect(direct.status).toBe(404);
    });

    it('assignee:me returns tasks assigned to the caller', async () => {
      const res = await api(base, tokenB, 'GET', '/v1/tasks?view=assignee:me', {
        workspaceId: ws,
      });
      expect(taskIds(res)).toEqual([projectTaskId]);
      const none = await api(base, tokenC, 'GET', '/v1/tasks?view=assignee:me', {
        workspaceId: ws,
      });
      expect(taskIds(none)).toHaveLength(0);
    });

    it('assignee:me also matches a SECONDARY (non-primary) assignee', async () => {
      const res = await api(base, tokenD, 'GET', '/v1/tasks?view=assignee:me', {
        workspaceId: ws,
      });
      expect(taskIds(res)).toEqual([projectTaskId]);
      // D is not primary — the assignee_id column is still B's.
      const direct = await api(base, tokenD, 'GET', `/v1/tasks/${projectTaskId}`, {
        workspaceId: ws,
      });
      expect(direct.body.task.assigneeId).not.toBe(userDId);
    });

    it('non-members cannot create into the project', async () => {
      const res = await api(base, tokenC, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'smuggle', projectId },
      });
      expect(res.status).toBe(404);
    });
  });

  describe('batch operations', () => {
    it('postpone moves due dates to the target day, preserving time-of-day', async () => {
      const a = await api(base, tokenA, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'batch-a', listId: workListId, dueAt: at9(-5) },
      });
      const b = await api(base, tokenA, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'batch-b', listId: workListId, dueAt: `${dayKey(-3)}T18:30:00.000Z` },
      });
      const res = await api(base, tokenA, 'POST', '/v1/tasks/batch?tz=UTC', {
        workspaceId: ws,
        body: { op: 'postpone', ids: [a.body.task.id, b.body.task.id], toDate: dayKey(0) },
      });
      expect(res.status).toBe(200);
      expect(res.body.ids).toHaveLength(2);

      const aAfter = await api(base, tokenA, 'GET', `/v1/tasks/${a.body.task.id}`, {
        workspaceId: ws,
      });
      expect(aAfter.body.task.dueAt).toBe(at9(0));
      const bAfter = await api(base, tokenA, 'GET', `/v1/tasks/${b.body.task.id}`, {
        workspaceId: ws,
      });
      expect(bAfter.body.task.dueAt).toBe(`${dayKey(0)}T18:30:00.000Z`);
    });

    it('bulk edit + bulk move; other users tasks silently excluded', async () => {
      const a = await api(base, tokenA, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'bulk-edit-me', listId: workListId },
      });
      const res = await api(base, tokenA, 'POST', '/v1/tasks/batch', {
        workspaceId: ws,
        body: { op: 'edit', ids: [a.body.task.id], patch: { priority: 'high', status: 'done' } },
      });
      expect(res.body.ids).toEqual([a.body.task.id]);
      const after = await api(base, tokenA, 'GET', `/v1/tasks/${a.body.task.id}`, {
        workspaceId: ws,
      });
      expect(after.body.task.priority).toBe('high');
      expect(after.body.task.status).toBe('done');

      const move = await api(base, tokenA, 'POST', '/v1/tasks/batch', {
        workspaceId: ws,
        body: { op: 'move', ids: [a.body.task.id], listId: inboxId },
      });
      expect(move.status).toBe(200);
      const moved = await api(base, tokenA, 'GET', `/v1/tasks/${a.body.task.id}`, {
        workspaceId: ws,
      });
      expect(moved.body.task.listId).toBe(inboxId);

      // B cannot batch-touch A's tasks: excluded, zero ids
      const denied = await api(base, tokenB, 'POST', '/v1/tasks/batch', {
        workspaceId: ws,
        body: { op: 'edit', ids: [a.body.task.id], patch: { priority: 'low' } },
      });
      expect(denied.status).toBe(200);
      expect(denied.body.ids).toHaveLength(0);
      const untouched = await api(base, tokenA, 'GET', `/v1/tasks/${a.body.task.id}`, {
        workspaceId: ws,
      });
      expect(untouched.body.task.priority).toBe('high');
    });
  });

  describe('reorder (midpoint + rebalance)', () => {
    let listId: string;
    let t1: string;
    let t2: string;
    let t3: string;

    beforeAll(async () => {
      const list = await api(base, tokenA, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'Reorder' },
      });
      listId = list.body.list.id;
      const mk = async (title: string) =>
        (
          await api(base, tokenA, 'POST', '/v1/tasks', {
            workspaceId: ws,
            body: { title, listId },
          })
        ).body.task.id as string;
      t1 = await mk('one');
      t2 = await mk('two');
      t3 = await mk('three');
    });

    const order = async () => {
      const res = await api(base, tokenA, 'GET', `/v1/tasks?view=list:${listId}`, {
        workspaceId: ws,
      });
      return res.body.tasks.map((t: { id: string }) => t.id);
    };

    it('moves a row between two siblings via midpoint insertion', async () => {
      expect(await order()).toEqual([t1, t2, t3]);
      const res = await api(base, tokenA, 'POST', `/v1/tasks/${t3}/reorder`, {
        workspaceId: ws,
        body: { afterId: t1, beforeId: t2 },
      });
      expect(res.status).toBe(200);
      expect(res.body.task.sortOrder).toBe(1.5);
      expect(await order()).toEqual([t1, t3, t2]);
    });

    it('moves to the head with only beforeId', async () => {
      await api(base, tokenA, 'POST', `/v1/tasks/${t2}/reorder`, {
        workspaceId: ws,
        body: { beforeId: t1 },
      });
      expect(await order()).toEqual([t2, t1, t3]);
    });

    it('rebalances the container when the float gap is exhausted', async () => {
      // Force a degenerate gap between t1 and t3
      await server.deps.sql`update tasks set sort_order = 5 where id = ${t1}::uuid`;
      await server.deps.sql`update tasks set sort_order = 5 + 1e-9 where id = ${t3}::uuid`;
      const res = await api(base, tokenA, 'POST', `/v1/tasks/${t2}/reorder`, {
        workspaceId: ws,
        body: { afterId: t1, beforeId: t3 },
      });
      expect(res.status).toBe(200);
      expect(await order()).toEqual([t1, t2, t3]);
      const rows = await server.deps
        .sql`select sort_order from tasks where list_id = ${listId}::uuid order by sort_order`;
      const gaps = rows.slice(1).map((r, i) => Number(r.sort_order) - Number(rows[i]!.sort_order));
      for (const gap of gaps) expect(gap).toBeGreaterThan(1e-6);
    });
  });

  describe('subtasks (parentTaskId)', () => {
    let subListId: string;

    beforeAll(async () => {
      const created = await api(base, tokenA, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'Subtasks' },
      });
      subListId = created.body.list.id;
    });

    const createTaskRaw = (body: Record<string, unknown>) =>
      api(base, tokenA, 'POST', '/v1/tasks', { workspaceId: ws, body });
    const createTask = async (body: Record<string, unknown>) => {
      const res = await createTaskRaw(body);
      expect(res.status).toBe(201);
      return res.body.task as { id: string; parentTaskId: string | null };
    };
    const createList = async (name: string) => {
      const res = await api(base, tokenA, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name },
      });
      return res.body.list as { id: string };
    };

    it('creates a subtask under a parent in the same list', async () => {
      const parent = await createTask({ title: 'Parent', listId: subListId });
      const child = await createTask({ title: 'Child', listId: subListId, parentTaskId: parent.id });
      expect(child.parentTaskId).toBe(parent.id);
    });

    it('rejects a subtask whose parent is itself a subtask (single-level)', async () => {
      const parent = await createTask({ title: 'P', listId: subListId });
      const child = await createTask({ title: 'C', listId: subListId, parentTaskId: parent.id });
      const res = await createTaskRaw({ title: 'GC', listId: subListId, parentTaskId: child.id });
      expect(res.status).toBe(400);
    });

    it('rejects a subtask whose parent is in a different list', async () => {
      const otherList = await createList('Other');
      const parent = await createTask({ title: 'P', listId: otherList.id });
      const res = await createTaskRaw({ title: 'C', listId: subListId, parentTaskId: parent.id });
      expect(res.status).toBe(400);
    });

    it('cascades soft-delete: deleting a parent hides its subtasks from active views', async () => {
      const parent = await createTask({ title: 'P', listId: subListId });
      const child = await createTask({ title: 'C', listId: subListId, parentTaskId: parent.id });
      const del = await api(base, tokenA, 'DELETE', `/v1/tasks/${parent.id}`, { workspaceId: ws });
      expect(del.status).toBe(200);
      // soft-delete only: the child must vanish from every active view.
      const all = await api(base, tokenA, 'GET', '/v1/tasks?view=all', { workspaceId: ws });
      expect(taskIds(all)).not.toContain(child.id);
      const list = await api(base, tokenA, 'GET', `/v1/tasks?view=list:${subListId}`, {
        workspaceId: ws,
      });
      expect(taskIds(list)).not.toContain(child.id);
    });

    it('top-level list view excludes children but reports counts', async () => {
      const parent = await createTask({ title: 'P', listId: subListId });
      await createTask({ title: 'C1', listId: subListId, parentTaskId: parent.id });
      await createTask({ title: 'C2', listId: subListId, parentTaskId: parent.id });
      const res = await api(base, tokenA, 'GET', `/v1/tasks?view=list:${subListId}`, {
        workspaceId: ws,
      });
      const view = res.body.tasks as {
        id: string;
        parentTaskId: string | null;
        subtaskCount: number;
        subtasks: unknown[];
      }[];
      const parentRow = view.find((t) => t.id === parent.id)!;
      expect(view.some((t) => t.parentTaskId === parent.id)).toBe(false);
      expect(parentRow.subtaskCount).toBe(2);
      expect(parentRow.subtasks).toHaveLength(2);
    });

    it('a dated subtask surfaces standalone in the today view, flat (no nested subtasks)', async () => {
      // Parent has no due date; only the child is due today.
      const parent = await createTask({ title: 'Trip prep', listId: subListId });
      const child = await createTask({
        title: 'Book flights',
        listId: subListId,
        parentTaskId: parent.id,
        dueAt: at9(0),
      });

      const today = await api(base, tokenA, 'GET', '/v1/tasks?view=today&tz=UTC', {
        workspaceId: ws,
      });
      // The child appears as its own top-level row; the undated parent does not.
      expect(taskIds(today)).toContain(child.id);
      expect(taskIds(today)).not.toContain(parent.id);
      // Date-scoped views are FLAT: no returned row carries a nested subtasks array,
      // so the personal-list UI can never double-render a dated child.
      const rows = today.body.tasks as { subtasks: unknown[] }[];
      expect(rows.every((t) => (t.subtasks ?? []).length === 0)).toBe(true);
    });

    it('a dated subtask stays nested (not top-level) in a non-date list view', async () => {
      const parent = await createTask({ title: 'Move house', listId: subListId });
      const child = await createTask({
        title: 'Pack kitchen',
        listId: subListId,
        parentTaskId: parent.id,
        dueAt: at9(0),
      });

      const list = await api(base, tokenA, 'GET', `/v1/tasks?view=list:${subListId}`, {
        workspaceId: ws,
      });
      const view = list.body.tasks as { id: string; subtasks: { id: string }[] }[];
      // The dated child is NOT its own top-level row here...
      expect(view.some((t) => t.id === child.id)).toBe(false);
      // ...it is nested under its parent instead.
      const parentRow = view.find((t) => t.id === parent.id)!;
      expect(parentRow.subtasks.map((s) => s.id)).toContain(child.id);
    });
  });

  it('sidebar counts match the views', async () => {
    const res = await api(base, tokenA, 'GET', '/v1/sidebar/counts?tz=UTC', { workspaceId: ws });
    expect(res.status).toBe(200);
    const counts = res.body.counts;

    const today = await api(base, tokenA, 'GET', '/v1/tasks?view=today&tz=UTC', {
      workspaceId: ws,
    });
    // recurring expansion can multiply entries; compare against distinct ids
    const distinctToday = new Set(today.body.tasks.map((t: { id: string }) => t.id)).size;
    expect(counts.today).toBe(distinctToday);

    const inbox = await api(base, tokenA, 'GET', '/v1/tasks?view=inbox', { workspaceId: ws });
    const openInbox = inbox.body.tasks.filter(
      (t: { status: string }) => !['done', 'wontdo'].includes(t.status),
    ).length;
    expect(counts.inbox).toBe(openInbox);
    expect(counts.perList[inboxId]).toBe(openInbox);
    expect(typeof counts.perTag).toBe('object');
  });
});
