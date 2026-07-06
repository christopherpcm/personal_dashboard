import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDb, createSql, type Db, type Sql } from '../src/client';
import { createWorkspace, upsertUserFromClaims } from '../src/bootstrap';
import { scopedDb } from '../src/scopedDb';
import { seed } from '../src/seed';
import { lists, memberships, projects, tasks, workspaces } from '../src/schema';
import { and, eq } from 'drizzle-orm';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('scopedDb + seed (real Postgres)', () => {
  let sql: Sql;
  let db: Db;

  beforeAll(async () => {
    sql = createSql(dbUrl, { max: 3 });
    db = createDb(sql);
  });

  afterAll(async () => {
    await sql?.end();
  });

  it('scopedDb injects workspace_id and owner_user_id (lists invisible across owners/workspaces)', async () => {
    const userA = await upsertUserFromClaims(db, { sub: 'dev-scope-a', email: 'scope-a@x.dev' });
    const userB = await upsertUserFromClaims(db, { sub: 'dev-scope-b', email: 'scope-b@x.dev' });
    const wsX = await createWorkspace(db, 'Scope X', userA.id);
    const wsY = await createWorkspace(db, 'Scope Y', userB.id);

    const aInX = scopedDb(db, wsX.id, userA.id);
    const created = await aInX.lists.create({ name: 'A private list' });
    expect(created.workspaceId).toBe(wsX.id);
    expect(created.ownerUserId).toBe(userA.id);

    // owner sees it
    const aLists = await aInX.lists.all();
    expect(aLists.map((l) => l.name)).toContain('A private list');

    // another user in the SAME workspace does not (owner_user_id injected)
    const bInX = scopedDb(db, wsX.id, userB.id);
    const bLists = await bInX.lists.all();
    expect(bLists.map((l) => l.name)).not.toContain('A private list');
    expect(await bInX.lists.byId(created.id)).toBeNull();

    // same user in a DIFFERENT workspace does not (workspace_id injected)
    const aInY = scopedDb(db, wsY.id, userA.id);
    expect(await aInY.lists.byId(created.id)).toBeNull();
  });

  it('personal-entity queries without a userId throw (fail closed)', async () => {
    const user = await upsertUserFromClaims(db, { sub: 'dev-scope-c', email: 'scope-c@x.dev' });
    const ws = await createWorkspace(db, 'Scope C', user.id);
    const anonymous = scopedDb(db, ws.id); // no userId
    await expect(anonymous.lists.all()).rejects.toThrow(/userId is required/);
  });

  it('tasks XOR check constraint rejects list+project and neither', async () => {
    const user = await upsertUserFromClaims(db, { sub: 'dev-xor', email: 'xor@x.dev' });
    const ws = await createWorkspace(db, 'XOR WS', user.id);
    const inbox = await db
      .select()
      .from(lists)
      .where(and(eq(lists.workspaceId, ws.id), eq(lists.isInbox, true)))
      .limit(1);
    const listId = inbox[0]?.id;
    if (!listId) throw new Error('missing inbox');
    const projRows = await db
      .insert(projects)
      .values({ workspaceId: ws.id, name: 'P', key: 'P', leadUserId: user.id })
      .returning();
    const projectId = projRows[0]?.id;
    if (!projectId) throw new Error('missing project');

    // drizzle wraps the postgres error; the constraint name is on the cause
    const violatesXor = (err: unknown): boolean => {
      let current: unknown = err;
      while (current instanceof Error) {
        if (current.message.includes('tasks_home_xor')) return true;
        current = current.cause;
      }
      return false;
    };

    // both homes -> rejected
    await expect(
      db
        .insert(tasks)
        .values({
          workspaceId: ws.id,
          listId,
          projectId,
          title: 'two homes',
          createdBy: user.id,
        })
        .catch((err: unknown) => Promise.reject(violatesXor(err) ? new Error('xor') : err)),
    ).rejects.toThrow('xor');

    // no home -> rejected
    await expect(
      db
        .insert(tasks)
        .values({ workspaceId: ws.id, title: 'homeless', createdBy: user.id })
        .catch((err: unknown) => Promise.reject(violatesXor(err) ? new Error('xor') : err)),
    ).rejects.toThrow('xor');

    // exactly one home -> accepted
    await expect(
      db.insert(tasks).values({ workspaceId: ws.id, listId, title: 'ok', createdBy: user.id }),
    ).resolves.toBeDefined();
  });

  it('seed creates demo workspace, 2 users, inboxes, tasks, project + sprint (and is idempotent)', async () => {
    const result = await seed(db); // db already has workspaces -> skips
    expect(result.seeded).toBe(false);

    const forced = await seed(db, { force: true });
    expect(forced.seeded).toBe(true);
    const wsId = forced.workspaceId;
    if (!wsId) throw new Error('seed returned no workspace id');

    const ws = await db.select().from(workspaces).where(eq(workspaces.id, wsId));
    expect(ws[0]?.name).toBe('FlowTick Demo');

    const members = await db
      .select()
      .from(memberships)
      .where(eq(memberships.workspaceId, wsId));
    expect(members.length).toBe(2);
    expect(members.map((m) => m.role).sort()).toEqual(['global_admin', 'member']);

    const inboxes = await db
      .select()
      .from(lists)
      .where(and(eq(lists.workspaceId, wsId), eq(lists.isInbox, true)));
    expect(inboxes.length).toBe(2); // one per user

    const seededTasks = await db.select().from(tasks).where(eq(tasks.workspaceId, wsId));
    expect(seededTasks.length).toBeGreaterThanOrEqual(6);
    expect(seededTasks.some((t) => t.projectId !== null)).toBe(true);
    expect(seededTasks.some((t) => t.listId !== null)).toBe(true);

    const projRows = await db.select().from(projects).where(eq(projects.workspaceId, wsId));
    expect(projRows.length).toBe(1);
    expect(projRows[0]?.key).toBe('WEB');
  });
});
