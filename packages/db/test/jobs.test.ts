import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDb, createSql, type Db, type Sql } from '../src/client';
import { claimDueReminders, withAdvisoryLock } from '../src/jobs';
import { createWorkspace, upsertUserFromClaims } from '../src/bootstrap';
import { lists, reminders, tasks } from '../src/schema';
import { and, eq } from 'drizzle-orm';

const dbUrl = inject('dbUrl');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!dbUrl)('advisory-locked jobs (real Postgres)', () => {
  let sqlA: Sql;
  let sqlB: Sql;
  let db: Db;

  beforeAll(async () => {
    // Two pools simulate two server processes / schedulers on one database.
    sqlA = createSql(dbUrl, { max: 3 });
    sqlB = createSql(dbUrl, { max: 3 });
    db = createDb(sqlA);
  });

  afterAll(async () => {
    await sqlA?.end();
    await sqlB?.end();
  });

  it('two concurrent schedulers -> the job body runs exactly once', async () => {
    let runs = 0;
    const job = async () => {
      runs += 1;
      await sleep(300); // hold the lock long enough for the loser to try
      return 'done';
    };

    const [a, b] = await Promise.all([
      withAdvisoryLock(sqlA, 'stats-rollup', job),
      withAdvisoryLock(sqlB, 'stats-rollup', job),
    ]);

    expect(runs).toBe(1);
    expect([a.ran, b.ran].sort()).toEqual([false, true]);
    const winner = a.ran ? a : b;
    expect(winner.result).toBe('done');
  });

  it('lock is released afterwards — a later run proceeds', async () => {
    const first = await withAdvisoryLock(sqlA, 'ical-fetch', async () => 1);
    const second = await withAdvisoryLock(sqlB, 'ical-fetch', async () => 2);
    expect(first).toEqual({ ran: true, result: 1 });
    expect(second).toEqual({ ran: true, result: 2 });
  });

  it('different job names do not contend', async () => {
    const [a, b] = await Promise.all([
      withAdvisoryLock(sqlA, 'job-one', async () => {
        await sleep(150);
        return 'one';
      }),
      withAdvisoryLock(sqlB, 'job-two', async () => {
        await sleep(150);
        return 'two';
      }),
    ]);
    expect(a).toEqual({ ran: true, result: 'one' });
    expect(b).toEqual({ ran: true, result: 'two' });
  });

  it('reminder claim (UPDATE … WHERE dispatched_at IS NULL … RETURNING) is idempotent under concurrency', async () => {
    // fixture: workspace + task + 20 due reminders
    const user = await upsertUserFromClaims(db, {
      sub: 'dev-jobs-user',
      email: 'jobs@flowtick.dev',
      name: 'Jobs Tester',
    });
    const workspace = await createWorkspace(db, 'Jobs WS', user.id);
    const inbox = await db
      .select()
      .from(lists)
      .where(and(eq(lists.workspaceId, workspace.id), eq(lists.isInbox, true)))
      .limit(1);
    const inboxId = inbox[0]?.id;
    if (!inboxId) throw new Error('missing inbox');
    const taskRows = await db
      .insert(tasks)
      .values({
        workspaceId: workspace.id,
        listId: inboxId,
        title: 'Remind me',
        createdBy: user.id,
      })
      .returning();
    const taskId = taskRows[0]?.id;
    if (!taskId) throw new Error('missing task');

    const due = new Date(Date.now() - 60_000);
    await db.insert(reminders).values(
      Array.from({ length: 20 }, () => ({
        taskId,
        workspaceId: workspace.id,
        remindAt: due,
        channel: 'inapp' as const,
      })),
    );

    const dbB = createDb(sqlB);
    const [claimedA, claimedB] = await Promise.all([
      claimDueReminders(db),
      claimDueReminders(dbB),
    ]);

    const ids = [...claimedA, ...claimedB].map((r) => r.id);
    // every reminder claimed exactly once across both concurrent dispatchers
    expect(ids.length).toBe(20);
    expect(new Set(ids).size).toBe(20);

    // a follow-up run claims nothing
    const again = await claimDueReminders(db);
    expect(again.length).toBe(0);
  });
});
