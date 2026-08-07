/**
 * Follow-up patch to the Summer Backlog migration
 * (scripts/2026-08-04-migrate-summer-backlog.ts): that migration ran BEFORE
 * FlowTick supported multiple assignees per task, so multi-owner spreadsheet
 * rows were collapsed to one primary assignee with the rest noted in the
 * description. Now that task_assignees exists, this backfills the real
 * additional owners (and the description-note rewrite that goes with it)
 * onto the 460 tasks that migration already created — without re-running the
 * migration itself (which would require deleting and recreating everything).
 *
 * Join key: the migration assigned `sortOrder` as a single incrementing
 * counter across ALL 460 tasks in `payload.tasks` order, so `sortOrder = i+1`
 * (1-indexed) in the target workspace uniquely identifies the live row for
 * `payload.tasks[i]` — confirmed zero title/description drift against the
 * live data before writing this script.
 *
 * For each task with `additionalOwnerEmails`:
 *  - inserts any missing task_assignees rows for the full set (primary +
 *    additional), onConflictDoNothing — safe to re-run,
 *  - promotes the first additional owner to primary (assigneeId) if the task
 *    had none (a generic placeholder like "Team" but a real named secondary
 *    owner),
 *  - overwrites descriptionMd with the payload's current text (the rewritten
 *    "Also worked on by" note) IF AND ONLY IF the live descriptionMd still
 *    exactly matches what the original migration wrote — refuses to touch a
 *    task whose description was edited since, so it never clobbers real work.
 *
 * Usage (from the repo root):
 *   pnpm --filter @flowtick/db exec tsx ../../scripts/2026-08-05-add-secondary-assignees.ts "<workspace name>"
 * Defaults to "Pureli - PCM". Honors DATABASE_URL; defaults to :5433.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, ilike, inArray, isNull } from 'drizzle-orm';
import { createDb, createSql } from '../packages/db/src/client';
import { taskAssignees, tasks, users, workspaces } from '../packages/db/src/schema';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/flowtick';
const DEFAULT_WORKSPACE_NAME = 'Pureli - PCM';

interface PayloadTask {
  title: string;
  ownerEmail: string | null;
  additionalOwnerEmails: string[];
  descriptionMd: string;
}
interface PayloadUser {
  email: string;
  name: string;
}
interface Payload {
  users: PayloadUser[];
  tasks: PayloadTask[];
}

const payload: Payload = JSON.parse(
  readFileSync(join(__dirname, '2026-08-04-summer-backlog-data.json'), 'utf-8'),
);

// Original migration's ORIGINAL text (pre-rewrite) for each task, used ONLY to
// detect drift: if the live row no longer matches this, someone has edited it
// since and we must not overwrite their edit.
const originalPayload: Payload = JSON.parse(
  readFileSync(join(__dirname, '2026-08-04-summer-backlog-data.ORIGINAL.json'), 'utf-8'),
);

async function main() {
  const wsArg = process.argv[2] ?? DEFAULT_WORKSPACE_NAME;
  const sql = createSql(DATABASE_URL, { max: 2 });
  const db = createDb(sql);

  try {
    const isUuid = /^[0-9a-f-]{36}$/i.test(wsArg);
    const wsRows = await db
      .select()
      .from(workspaces)
      .where(isUuid ? eq(workspaces.id, wsArg) : ilike(workspaces.name, wsArg))
      .limit(1);
    const ws = wsRows[0];
    if (!ws) {
      console.error(`[patch] no workspace matching "${wsArg}".`);
      process.exitCode = 1;
      return;
    }
    console.log(`[patch] workspace "${ws.name}" (${ws.id})`);

    const liveRows = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.workspaceId, ws.id), isNull(tasks.deletedAt)));
    const bySortOrder = new Map(liveRows.map((r) => [r.sortOrder, r]));

    const userRows = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(inArray(users.email, payload.users.map((u) => u.email)));
    const userIdByEmail = new Map(userRows.map((r) => [r.email, r.id]));

    let assigneeRowsAdded = 0;
    let promoted = 0;
    let descriptionsUpdated = 0;
    let descriptionsSkippedDrift = 0;
    let tasksTouched = 0;

    for (let i = 0; i < payload.tasks.length; i++) {
      const t = payload.tasks[i];
      const orig = originalPayload.tasks[i];
      if (t.additionalOwnerEmails.length === 0 && t.descriptionMd === orig.descriptionMd) continue;

      const live = bySortOrder.get(i + 1);
      if (!live) {
        console.warn(`[patch] no live task at sortOrder ${i + 1} ("${t.title}") — skipping`);
        continue;
      }
      if (live.title !== t.title) {
        console.warn(`[patch] title mismatch at sortOrder ${i + 1}: "${live.title}" vs "${t.title}" — skipping`);
        continue;
      }

      let touchedThisTask = false;

      // Promote: sheet named a real secondary owner but the task had no primary.
      if (!live.assigneeId && t.ownerEmail) {
        const uid = userIdByEmail.get(t.ownerEmail);
        if (uid) {
          await db.update(tasks).set({ assigneeId: uid, updatedAt: new Date() }).where(eq(tasks.id, live.id));
          promoted++;
          touchedThisTask = true;
        }
      }

      // Full assignee set (primary + additional) — insert whatever's missing.
      const fullSet = [...new Set([t.ownerEmail, ...t.additionalOwnerEmails].filter((e): e is string => !!e))];
      const setUserIds = fullSet.map((e) => userIdByEmail.get(e)).filter((id): id is string => !!id);
      if (setUserIds.length > 0) {
        const rows = await db
          .insert(taskAssignees)
          .values(setUserIds.map((userId) => ({ taskId: live.id, userId, workspaceId: ws.id })))
          .onConflictDoNothing()
          .returning();
        if (rows.length > 0) {
          assigneeRowsAdded += rows.length;
          touchedThisTask = true;
        }
      }

      // Description rewrite — only if untouched since the original migration.
      if (t.descriptionMd !== orig.descriptionMd) {
        if (live.descriptionMd === orig.descriptionMd) {
          await db
            .update(tasks)
            .set({ descriptionMd: t.descriptionMd, updatedAt: new Date() })
            .where(eq(tasks.id, live.id));
          descriptionsUpdated++;
          touchedThisTask = true;
        } else {
          console.warn(`[patch] description drift at sortOrder ${i + 1} ("${t.title}") — leaving as-is`);
          descriptionsSkippedDrift++;
        }
      }

      if (touchedThisTask) tasksTouched++;
    }

    console.log(`[patch] tasks touched: ${tasksTouched}`);
    console.log(`[patch] task_assignees rows added: ${assigneeRowsAdded}`);
    console.log(`[patch] tasks promoted from unassigned: ${promoted}`);
    console.log(`[patch] descriptions rewritten: ${descriptionsUpdated}`);
    if (descriptionsSkippedDrift > 0) {
      console.log(`[patch] descriptions left alone due to drift: ${descriptionsSkippedDrift}`);
    }
    console.log('[patch] done.');
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error('[patch] failed:', err);
  process.exitCode = 1;
});
