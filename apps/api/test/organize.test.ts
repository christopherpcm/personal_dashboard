/**
 * Lists / folders / tags / filters integration tests (plan.md §6.2 / §12):
 * owner-scoped CRUD, nested tags, filter rule translation (AND/OR over
 * list/tag/date/priority/keyword), list reorder, and personal privacy.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

const dayKey = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);
const at9 = (offsetDays: number) => `${dayKey(offsetDays)}T09:00:00.000Z`;

describe.skipIf(!dbUrl)('lists/folders/tags/filters (integration)', () => {
  let server: RunningServer;
  let base: string;
  let tokenA: string;
  let tokenB: string; // same workspace, member
  let ws: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    tokenA = await devLogin(base, 'org-a@flowtick.dev', 'Org A');
    tokenB = await devLogin(base, 'org-b@flowtick.dev', 'Org B');
    ws = await createWorkspaceViaApi(base, tokenA, 'Org WS');
    await api(base, tokenA, 'POST', `/v1/workspaces/${ws}/invites`, {
      workspaceId: ws,
      body: { email: 'org-b@flowtick.dev', role: 'member' },
    });
    await api(base, tokenB, 'GET', '/v1/workspaces');
  });

  afterAll(async () => {
    await server?.close();
  });

  describe('lists', () => {
    let listId: string;

    it('full CRUD with color/emoji', async () => {
      const created = await api(base, tokenA, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'Groceries', color: '#4CAF83', emoji: '🛒' },
      });
      expect(created.status).toBe(201);
      listId = created.body.list.id;

      const patched = await api(base, tokenA, 'PATCH', `/v1/lists/${listId}`, {
        workspaceId: ws,
        body: { name: 'Errands', color: '#D9534F' },
      });
      expect(patched.status).toBe(200);
      expect(patched.body.list.name).toBe('Errands');
      expect(patched.body.list.color).toBe('#D9534F');
    });

    it('the Inbox cannot be renamed or deleted', async () => {
      const lists = await api(base, tokenA, 'GET', '/v1/lists', { workspaceId: ws });
      const inbox = lists.body.lists.find((l: { isInbox: boolean }) => l.isInbox);
      const rename = await api(base, tokenA, 'PATCH', `/v1/lists/${inbox.id}`, {
        workspaceId: ws,
        body: { name: 'Not inbox' },
      });
      expect(rename.status).toBe(409);
      const del = await api(base, tokenA, 'DELETE', `/v1/lists/${inbox.id}`, { workspaceId: ws });
      expect(del.status).toBe(409);
    });

    it('personal privacy: B cannot read/patch/delete A lists', async () => {
      const read = await api(base, tokenB, 'GET', `/v1/lists/${listId}`, { workspaceId: ws });
      expect(read.status).toBe(404);
      const patch = await api(base, tokenB, 'PATCH', `/v1/lists/${listId}`, {
        workspaceId: ws,
        body: { name: 'hijack' },
      });
      expect(patch.status).toBe(404);
      const del = await api(base, tokenB, 'DELETE', `/v1/lists/${listId}`, { workspaceId: ws });
      expect(del.status).toBe(404);
    });

    it('deleting a list trashes its tasks', async () => {
      const task = await api(base, tokenA, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'buy milk', listId },
      });
      const del = await api(base, tokenA, 'DELETE', `/v1/lists/${listId}`, { workspaceId: ws });
      expect(del.status).toBe(200);

      const lists = await api(base, tokenA, 'GET', '/v1/lists', { workspaceId: ws });
      expect(lists.body.lists.some((l: { id: string }) => l.id === listId)).toBe(false);

      const trash = await api(base, tokenA, 'GET', '/v1/tasks?view=trash', { workspaceId: ws });
      expect(trash.body.tasks.map((t: { id: string }) => t.id)).toContain(task.body.task.id);
    });

    it('reorders lists via midpoint insertion', async () => {
      const mk = async (name: string) =>
        (await api(base, tokenA, 'POST', '/v1/lists', { workspaceId: ws, body: { name } })).body
          .list.id as string;
      const l1 = await mk('r-one');
      const l2 = await mk('r-two');
      const l3 = await mk('r-three');

      const res = await api(base, tokenA, 'POST', `/v1/lists/${l3}/reorder`, {
        workspaceId: ws,
        body: { afterId: l1, beforeId: l2 },
      });
      expect(res.status).toBe(200);

      const lists = await api(base, tokenA, 'GET', '/v1/lists', { workspaceId: ws });
      const order = lists.body.lists
        .filter((l: { id: string }) => [l1, l2, l3].includes(l.id))
        .map((l: { id: string }) => l.id);
      expect(order).toEqual([l1, l3, l2]);
    });
  });

  describe('folders', () => {
    it('create folder, file a list into it, delete floats the list back out', async () => {
      const folder = await api(base, tokenA, 'POST', '/v1/folders', {
        workspaceId: ws,
        body: { name: 'Work stuff' },
      });
      expect(folder.status).toBe(201);
      const folderId = folder.body.folder.id;

      const list = await api(base, tokenA, 'POST', '/v1/lists', {
        workspaceId: ws,
        body: { name: 'In folder', folderId },
      });
      expect(list.body.list.folderId).toBe(folderId);

      const renamed = await api(base, tokenA, 'PATCH', `/v1/folders/${folderId}`, {
        workspaceId: ws,
        body: { name: 'Day job' },
      });
      expect(renamed.body.folder.name).toBe('Day job');

      // B sees no folders
      const asB = await api(base, tokenB, 'GET', '/v1/folders', { workspaceId: ws });
      expect(asB.body.folders).toHaveLength(0);

      const del = await api(base, tokenA, 'DELETE', `/v1/folders/${folderId}`, {
        workspaceId: ws,
      });
      expect(del.status).toBe(204);
      const after = await api(base, tokenA, 'GET', `/v1/lists/${list.body.list.id}`, {
        workspaceId: ws,
      });
      expect(after.body.list.folderId).toBeNull();
    });
  });

  describe('tags', () => {
    it('nested CRUD; same-name create returns the existing tag', async () => {
      const parent = await api(base, tokenA, 'POST', '/v1/tags', {
        workspaceId: ws,
        body: { name: 'work', color: '#4772FA' },
      });
      expect(parent.status).toBe(201);
      const child = await api(base, tokenA, 'POST', '/v1/tags', {
        workspaceId: ws,
        body: { name: 'meetings', parentTagId: parent.body.tag.id },
      });
      expect(child.status).toBe(201);
      expect(child.body.tag.parentTagId).toBe(parent.body.tag.id);

      const dup = await api(base, tokenA, 'POST', '/v1/tags', {
        workspaceId: ws,
        body: { name: 'WORK' },
      });
      expect(dup.status).toBe(200);
      expect(dup.body.tag.id).toBe(parent.body.tag.id);

      // cycle rejected
      const cycle = await api(base, tokenA, 'PATCH', `/v1/tags/${parent.body.tag.id}`, {
        workspaceId: ws,
        body: { parentTagId: child.body.tag.id },
      });
      expect(cycle.status).toBe(409);

      // B sees zero of A's tags and cannot touch them
      const asB = await api(base, tokenB, 'GET', '/v1/tags', { workspaceId: ws });
      expect(asB.body.tags).toHaveLength(0);
      const bPatch = await api(base, tokenB, 'PATCH', `/v1/tags/${parent.body.tag.id}`, {
        workspaceId: ws,
        body: { name: 'stolen' },
      });
      expect(bPatch.status).toBe(404);
    });

    it('deleting a tag untags tasks (cascade)', async () => {
      const tag = await api(base, tokenA, 'POST', '/v1/tags', {
        workspaceId: ws,
        body: { name: 'temp' },
      });
      const task = await api(base, tokenA, 'POST', '/v1/tasks', {
        workspaceId: ws,
        body: { title: 'tagged then untagged', tagIds: [tag.body.tag.id] },
      });
      expect(task.body.task.tagIds).toEqual([tag.body.tag.id]);

      const del = await api(base, tokenA, 'DELETE', `/v1/tags/${tag.body.tag.id}`, {
        workspaceId: ws,
      });
      expect(del.status).toBe(204);
      const after = await api(base, tokenA, 'GET', `/v1/tasks/${task.body.task.id}`, {
        workspaceId: ws,
      });
      expect(after.body.task.tagIds).toEqual([]);
    });
  });

  describe('filters (custom smart lists + translator)', () => {
    let workList: string;
    let homeList: string;
    let urgentTag: string;
    let tHighWork: string; // high priority, work list, keyword "report", due today
    let tLowHome: string; // low priority, home list, overdue
    let tNoDate: string; // med priority, home list, no date, tagged urgent

    beforeAll(async () => {
      const mkList = async (name: string) =>
        (await api(base, tokenA, 'POST', '/v1/lists', { workspaceId: ws, body: { name } })).body
          .list.id as string;
      workList = await mkList('F-Work');
      homeList = await mkList('F-Home');
      const tag = await api(base, tokenA, 'POST', '/v1/tags', {
        workspaceId: ws,
        body: { name: 'urgent' },
      });
      urgentTag = tag.body.tag.id;

      const mkTask = async (body: Record<string, unknown>) =>
        (await api(base, tokenA, 'POST', '/v1/tasks', { workspaceId: ws, body })).body.task
          .id as string;
      tHighWork = await mkTask({
        title: 'Quarterly report draft',
        listId: workList,
        priority: 'high',
        dueAt: at9(0),
      });
      tLowHome = await mkTask({
        title: 'water plants',
        listId: homeList,
        priority: 'low',
        dueAt: at9(-3),
      });
      tNoDate = await mkTask({
        title: 'research vacuum robots',
        listId: homeList,
        priority: 'med',
        tagIds: [urgentTag],
      });
    });

    const runFilter = async (rules: unknown) => {
      const created = await api(base, tokenA, 'POST', '/v1/filters', {
        workspaceId: ws,
        body: { name: `f-${Math.random().toString(36).slice(2, 8)}`, rules },
      });
      expect(created.status).toBe(201);
      const res = await api(
        base,
        tokenA,
        'GET',
        `/v1/tasks?view=filter:${created.body.filter.id}&tz=UTC`,
        { workspaceId: ws },
      );
      expect(res.status).toBe(200);
      return {
        filterId: created.body.filter.id as string,
        ids: res.body.tasks.map((t: { id: string }) => t.id) as string[],
      };
    };

    it('AND combinator: list + priority + keyword + date', async () => {
      const { ids } = await runFilter({
        combinator: 'and',
        conditions: [
          { field: 'list', listIds: [workList] },
          { field: 'priority', priorities: ['high'] },
          { field: 'keyword', keyword: 'report' },
          { field: 'date', preset: 'today' },
        ],
      });
      expect(ids).toEqual([tHighWork]);
    });

    it('OR combinator unions conditions', async () => {
      const { ids } = await runFilter({
        combinator: 'or',
        conditions: [
          { field: 'priority', priorities: ['high'] },
          { field: 'tag', tagIds: [urgentTag] },
        ],
      });
      expect(ids).toEqual(expect.arrayContaining([tHighWork, tNoDate]));
      expect(ids).not.toContain(tLowHome);
    });

    it('date presets: overdue and nodate', async () => {
      const overdue = await runFilter({
        combinator: 'and',
        conditions: [
          { field: 'list', listIds: [homeList] },
          { field: 'date', preset: 'overdue' },
        ],
      });
      expect(overdue.ids).toEqual([tLowHome]);

      const nodate = await runFilter({
        combinator: 'and',
        conditions: [
          { field: 'list', listIds: [homeList] },
          { field: 'date', preset: 'nodate' },
        ],
      });
      expect(nodate.ids).toEqual([tNoDate]);
    });

    it('keyword matching is case-insensitive and escapes like-wildcards', async () => {
      const upper = await runFilter({
        combinator: 'and',
        conditions: [{ field: 'keyword', keyword: 'REPORT' }],
      });
      expect(upper.ids).toContain(tHighWork);

      const wildcard = await runFilter({
        combinator: 'and',
        conditions: [{ field: 'keyword', keyword: '%' }],
      });
      expect(wildcard.ids).toHaveLength(0);
    });

    it('filter CRUD + privacy: B cannot see or use A filters', async () => {
      const { filterId } = await runFilter({ combinator: 'and', conditions: [] });

      const renamed = await api(base, tokenA, 'PATCH', `/v1/filters/${filterId}`, {
        workspaceId: ws,
        body: { name: 'renamed filter' },
      });
      expect(renamed.status).toBe(200);

      const asB = await api(base, tokenB, 'GET', '/v1/filters', { workspaceId: ws });
      expect(asB.body.filters).toHaveLength(0);
      const bView = await api(base, tokenB, 'GET', `/v1/tasks?view=filter:${filterId}`, {
        workspaceId: ws,
      });
      expect(bView.status).toBe(404);
      const bPatch = await api(base, tokenB, 'PATCH', `/v1/filters/${filterId}`, {
        workspaceId: ws,
        body: { name: 'stolen' },
      });
      expect(bPatch.status).toBe(404);

      const del = await api(base, tokenA, 'DELETE', `/v1/filters/${filterId}`, {
        workspaceId: ws,
      });
      expect(del.status).toBe(204);
      const gone = await api(base, tokenA, 'GET', `/v1/tasks?view=filter:${filterId}`, {
        workspaceId: ws,
      });
      expect(gone.status).toBe(404);
    });

    it('invalid rules are rejected with 400', async () => {
      const res = await api(base, tokenA, 'POST', '/v1/filters', {
        workspaceId: ws,
        body: { name: 'bad', rules: { conditions: [{ field: 'sprint' }] } },
      });
      expect(res.status).toBe(400);
    });
  });
});
