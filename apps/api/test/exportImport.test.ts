/**
 * Export/import (plan.md §6.9): JSON round-trip (export -> fresh workspace ->
 * import -> deep-equal on the essentials), CSV export + import basics, and
 * per-user scoping of the exported data.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { WORKSPACE_HEADER } from '@flowtick/shared';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import { createPersonalTaskViaApi } from './notifyHelpers';

const dbUrl = inject('dbUrl');

interface ExportedTask {
  id?: string;
  title: string;
  listName: string;
  status?: string;
  priority?: string;
  dueAt?: string | null;
  tags?: string[];
  parentTaskId?: string | null;
}

/** Reduce a task to the fields that must survive the round-trip. */
function essence(t: ExportedTask) {
  return {
    title: t.title,
    listName: t.listName,
    status: t.status ?? 'open',
    priority: t.priority ?? 'none',
    dueAt: t.dueAt ?? null,
    tags: [...(t.tags ?? [])].sort(),
  };
}

const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);

describe.skipIf(!dbUrl)('export / import (integration)', () => {
  let server: RunningServer;
  let base: string;
  let token: string;
  let ws: string;
  const actor = { token: '', id: '', email: 'exp-user@flowtick.dev' };

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    token = await devLogin(base, actor.email, 'Export User');
    actor.token = token;
    const me = await api(base, token, 'GET', '/v1/me');
    actor.id = me.body.user.id;
    ws = await createWorkspaceViaApi(base, token, 'export ws');

    // fixture: a list, tags, tasks with satellites, a habit
    const list = await api(base, token, 'POST', '/v1/lists', {
      workspaceId: ws,
      body: { name: 'Work', color: '#6366F1', emoji: '💼' },
    });
    const listId = list.body.list.id as string;
    const tagA = await api(base, token, 'POST', '/v1/tags', {
      workspaceId: ws,
      body: { name: 'deep', color: '#4CAF83' },
    });
    const tagB = await api(base, token, 'POST', '/v1/tags', {
      workspaceId: ws,
      body: { name: 'urgent' },
    });

    await createPersonalTaskViaApi(base, actor, ws, {
      title: 'Quarterly report',
      listId,
      priority: 'high',
      dueAt: '2026-07-10T09:00:00.000Z',
      descriptionMd: 'Numbers + narrative',
      tagIds: [tagA.body.tag.id, tagB.body.tag.id],
    });
    await createPersonalTaskViaApi(base, actor, ws, { title: 'Inbox floater' }); // lands in Inbox
    const done = await createPersonalTaskViaApi(base, actor, ws, {
      title: 'Already done',
      listId,
    });
    await api(base, token, 'POST', `/v1/tasks/${done.id}/complete`, { workspaceId: ws });

    await api(base, token, 'POST', '/v1/habits', {
      workspaceId: ws,
      body: { name: 'Stretch', frequency: { type: 'daily' }, icon: '🙆' },
    });
  });

  afterAll(async () => {
    await server?.close();
  });

  it('JSON round-trip: export -> new workspace -> import -> deep-equal essentials', async () => {
    const exported = await api(base, token, 'GET', '/v1/export?format=json', {
      workspaceId: ws,
    });
    expect(exported.status).toBe(200);
    const doc = exported.body;
    expect(doc.version).toBe(1);
    expect(doc.tasks).toHaveLength(3);
    expect(doc.lists.map((l: { name: string }) => l.name).sort()).toEqual(['Inbox', 'Work']);
    expect(doc.tags.map((t: { name: string }) => t.name).sort()).toEqual(['deep', 'urgent']);
    expect(doc.habits.map((h: { name: string }) => h.name)).toEqual(['Stretch']);

    // wipe-to-new-workspace: import into a brand-new workspace
    const ws2 = await createWorkspaceViaApi(base, token, 'export ws reborn');
    const imported = await api(base, token, 'POST', '/v1/import', {
      workspaceId: ws2,
      body: doc,
    });
    expect(imported.status).toBe(201);
    expect(imported.body.imported.tasks).toBe(3);
    expect(imported.body.imported.lists).toBe(1); // Work (Inbox already exists)
    expect(imported.body.imported.tags).toBe(2);
    expect(imported.body.imported.habits).toBe(1);

    const reExported = await api(base, token, 'GET', '/v1/export?format=json', {
      workspaceId: ws2,
    });
    expect(reExported.status).toBe(200);

    const before = (doc.tasks as ExportedTask[]).map(essence).sort(byTitle);
    const after = (reExported.body.tasks as ExportedTask[]).map(essence).sort(byTitle);
    expect(after).toEqual(before);
    expect(reExported.body.lists.map((l: { name: string }) => l.name).sort()).toEqual(
      doc.lists.map((l: { name: string }) => l.name).sort(),
    );
    expect(reExported.body.tags.map((t: { name: string }) => t.name).sort()).toEqual(
      doc.tags.map((t: { name: string }) => t.name).sort(),
    );
    expect(reExported.body.habits.map((h: { name: string }) => h.name)).toEqual(['Stretch']);
  });

  it('JSON round-trip: parent/child tasks re-link via parentTaskId in a fresh workspace', async () => {
    const wsp = await createWorkspaceViaApi(base, token, 'parent-child ws');
    const list = await api(base, token, 'POST', '/v1/lists', {
      workspaceId: wsp,
      body: { name: 'PC' },
    });
    const listId = list.body.list.id as string;
    const parent = await createPersonalTaskViaApi(base, actor, wsp, {
      title: 'Parent task',
      listId,
    });
    const child = await createPersonalTaskViaApi(base, actor, wsp, {
      title: 'Child task',
      listId,
      parentTaskId: parent.id,
    });
    expect(child.parentTaskId).toBe(parent.id);

    const exported = await api(base, token, 'GET', '/v1/export?format=json', { workspaceId: wsp });
    expect(exported.status).toBe(200);
    const exTasks = exported.body.tasks as ExportedTask[];
    const exParent = exTasks.find((t) => t.title === 'Parent task');
    const exChild = exTasks.find((t) => t.title === 'Child task');
    expect(exChild?.parentTaskId).toBe(exParent?.id); // export carries the parent link

    // re-import into a brand-new workspace (ids are regenerated)
    const wsp2 = await createWorkspaceViaApi(base, token, 'parent-child ws reborn');
    const imported = await api(base, token, 'POST', '/v1/import', {
      workspaceId: wsp2,
      body: exported.body,
    });
    expect(imported.status).toBe(201);
    expect(imported.body.imported.tasks).toBe(2);

    const re = await api(base, token, 'GET', '/v1/export?format=json', { workspaceId: wsp2 });
    const reTasks = re.body.tasks as ExportedTask[];
    const reParent = reTasks.find((t) => t.title === 'Parent task');
    const reChild = reTasks.find((t) => t.title === 'Child task');
    // the child comes back pointing at the RE-IMPORTED parent's new id
    expect(reChild?.parentTaskId).toBe(reParent?.id);
    expect(reParent?.parentTaskId ?? null).toBeNull();
  });

  it('CSV export has the basic columns; CSV import recreates tasks/lists/tags', async () => {
    const res = await fetch(`${base}/v1/export?format=csv`, {
      headers: { authorization: `Bearer ${token}`, [WORKSPACE_HEADER]: ws },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    const csv = await res.text();
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('title,list,status,priority,dueAt,tags,description');
    expect(lines.length).toBe(4); // header + 3 tasks
    expect(csv).toContain('Quarterly report,Work,open,high,2026-07-10T09:00:00.000Z,deep;urgent');

    const ws3 = await createWorkspaceViaApi(base, token, 'csv import ws');
    const importRes = await fetch(`${base}/v1/import`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        [WORKSPACE_HEADER]: ws3,
        'content-type': 'text/csv',
      },
      body: csv,
    });
    expect(importRes.status).toBe(201);
    const summary = (await importRes.json()) as { imported: { tasks: number; lists: number } };
    expect(summary.imported.tasks).toBe(3);

    const check = await api(base, token, 'GET', '/v1/export?format=json', { workspaceId: ws3 });
    const titles = check.body.tasks.map((t: { title: string }) => t.title).sort();
    expect(titles).toEqual(['Already done', 'Inbox floater', 'Quarterly report']);
    const report = check.body.tasks.find(
      (t: { title: string }) => t.title === 'Quarterly report',
    ) as ExportedTask;
    expect(report.listName).toBe('Work');
    expect(report.priority).toBe('high');
    expect((report.tags ?? []).sort()).toEqual(['deep', 'urgent']);
  });

  it('PERSONAL SCOPING: another user in the same workspace exports only their own data', async () => {
    const otherToken = await devLogin(base, 'exp-other@flowtick.dev', 'Export Other');
    // join the workspace via invite
    await api(base, token, 'POST', `/v1/workspaces/${ws}/invites`, {
      workspaceId: ws,
      body: { email: 'exp-other@flowtick.dev', role: 'member' },
    });
    await api(base, otherToken, 'GET', '/v1/me'); // accepts the invite

    const res = await api(base, otherToken, 'GET', '/v1/export?format=json', {
      workspaceId: ws,
    });
    expect(res.status).toBe(200);
    expect(res.body.tasks).toHaveLength(0);
    expect(res.body.lists.map((l: { name: string }) => l.name)).toEqual(['Inbox']);
    expect(res.body.tags).toHaveLength(0);
    expect(res.body.habits).toHaveLength(0);
  });

  it('import validation: malformed document -> 400', async () => {
    const res = await api(base, token, 'POST', '/v1/import', {
      workspaceId: ws,
      body: { tasks: [{ notATitle: true }] },
    });
    expect(res.status).toBe(400);
  });
});
