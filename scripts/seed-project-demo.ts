/**
 * Add demo sprints + tasks to an EXISTING project, for demo/testing purposes.
 * Does not create the project itself — point it at one that already exists.
 *
 * Usage (from repo root — tsx isn't hoisted to the root, so run it through
 * a workspace package that has it, e.g. @flowtick/db; `--filter ... exec`
 * runs with that package's directory as its CWD, hence the `../../`):
 *   pnpm --filter @flowtick/db exec tsx ../../scripts/seed-project-demo.ts "<project name or id>" [taskCount] [sprintCount]
 *
 * Examples:
 *   pnpm --filter @flowtick/db exec tsx ../../scripts/seed-project-demo.ts SmartPond
 *   pnpm --filter @flowtick/db exec tsx ../../scripts/seed-project-demo.ts SmartPond 30 3
 *
 * Honors DATABASE_URL; defaults to the local embedded dev DB on :5433.
 *
 * Creates `sprintCount` sprints (default 3: one completed, one active, one
 * planned) and spreads `taskCount` tasks (default 25) across them + a
 * backlog bucket, cycling through every status (open/in_progress/review/
 * done/wontdo) and priority (none/low/med/high), mixing in due dates,
 * assignees (existing project members, round-robin), and a few subtasks
 * (child tasks via parentTaskId) on the first task, so the demo shows off
 * every task feature.
 */
import { createDb, createSql } from '../packages/db/src/client';
import {
  projectMembers,
  projects,
  sprints,
  tasks,
} from '../packages/db/src/schema';
import { and, eq, isNull, ilike } from 'drizzle-orm';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/flowtick';

const STATUSES = ['open', 'in_progress', 'review', 'done', 'wontdo'] as const;
const PRIORITIES = ['none', 'low', 'med', 'high'] as const;

const TITLE_WORDS = [
  'Fix', 'Build', 'Design', 'Investigate', 'Refactor', 'Add', 'Improve', 'Test',
  'Document', 'Optimize', 'Review', 'Automate', 'Migrate', 'Debug', 'Ship',
];
const TITLE_SUBJECTS = [
  'sensor calibration flow', 'dashboard filters', 'alert notification service',
  'API rate limiting', 'onboarding checklist', 'mobile push handler',
  'data export pipeline', 'user permissions UI', 'billing integration',
  'search indexing job', 'audit log viewer', 'health-check endpoint',
  'caching layer', 'websocket reconnect logic', 'CSV import validation',
];

function randomTitle(i: number): string {
  const word = TITLE_WORDS[i % TITLE_WORDS.length];
  const subject = TITLE_SUBJECTS[(i * 3 + 1) % TITLE_SUBJECTS.length];
  return `${word} ${subject}`;
}

async function main() {
  const projectArg = process.argv[2];
  const taskCount = Number(process.argv[3] ?? 25);
  const sprintCount = Math.min(Math.max(Number(process.argv[4] ?? 3), 1), 3);

  if (!projectArg) {
    console.error('Usage: npx tsx scripts/seed-project-demo.ts "<project name or id>" [taskCount] [sprintCount]');
    process.exitCode = 1;
    return;
  }

  const sql = createSql(DATABASE_URL, { max: 2 });
  const db = createDb(sql);

  try {
    const isUuid = /^[0-9a-f-]{36}$/i.test(projectArg);
    const rows = await db
      .select()
      .from(projects)
      .where(
        and(
          isNull(projects.deletedAt),
          isUuid ? eq(projects.id, projectArg) : ilike(projects.name, projectArg),
        ),
      )
      .limit(1);
    const project = rows[0];
    if (!project) {
      console.error(`No project found matching "${projectArg}". Check the name/id and try again.`);
      process.exitCode = 1;
      return;
    }
    console.log(`[demo] targeting project "${project.name}" (${project.id})`);

    const members = await db
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .where(eq(projectMembers.projectId, project.id));
    if (members.length === 0) {
      console.error('This project has no members yet — add at least one member before running this.');
      process.exitCode = 1;
      return;
    }
    const assigneeIds = members.map((m) => m.userId);
    const pick = (i: number) => assigneeIds[i % assigneeIds.length] as string;

    // --- sprints -------------------------------------------------------
    const now = new Date();
    const dayMs = 24 * 60 * 60 * 1000;
    const sprintDefs = [
      { name: 'Sprint — Completed', status: 'completed' as const, startOffset: -28, endOffset: -1 },
      { name: 'Sprint — Active', status: 'active' as const, startOffset: -3, endOffset: 11 },
      { name: 'Sprint — Planned', status: 'planned' as const, startOffset: 12, endOffset: 26 },
    ].slice(0, sprintCount);

    const createdSprints = [];
    for (const s of sprintDefs) {
      const iso = (offset: number) => new Date(now.getTime() + offset * dayMs).toISOString().slice(0, 10);
      const [row] = await db
        .insert(sprints)
        .values({
          workspaceId: project.workspaceId,
          projectId: project.id,
          name: s.name,
          startDate: iso(s.startOffset),
          endDate: iso(s.endOffset),
          status: s.status,
        })
        .returning();
      if (row) createdSprints.push(row);
    }
    console.log(`[demo] created ${createdSprints.length} sprint(s): ${createdSprints.map((s) => s.name).join(', ')}`);

    // --- tasks: cycle through every status + priority, spread across
    //     sprints + a backlog bucket, so every combination shows up -------
    const buckets = [...createdSprints.map((s) => s.id), null]; // null = backlog
    const rowsToInsert: (typeof tasks.$inferInsert)[] = [];
    for (let i = 0; i < taskCount; i++) {
      const status = STATUSES[i % STATUSES.length];
      const priority = PRIORITIES[Math.floor(i / STATUSES.length) % PRIORITIES.length];
      const sprintId = buckets[i % buckets.length] ?? null;
      const hasDueDate = i % 3 !== 0; // ~2/3 of tasks get a due date
      rowsToInsert.push({
        workspaceId: project.workspaceId,
        projectId: project.id,
        sprintId,
        title: randomTitle(i),
        status,
        priority,
        assigneeId: pick(i),
        estimatePoints: [1, 2, 3, 5, 8][i % 5],
        dueAt: hasDueDate ? new Date(now.getTime() + (i - Math.floor(taskCount / 2)) * dayMs) : null,
        sortOrder: i + 1,
        createdBy: assigneeIds[0] as string,
        completedAt: status === 'done' ? new Date(now.getTime() - i * 3600_000) : null,
      });
    }
    const inserted = await db.insert(tasks).values(rowsToInsert).returning({ id: tasks.id });
    console.log(`[demo] created ${inserted.length} tasks across ${createdSprints.length} sprint(s) + backlog`);

    // A few subtasks on the first task, for feature variety. Subtasks are now
    // just tasks with parentTaskId set (same project/sprint as the parent).
    const first = inserted[0];
    if (first) {
      await db.insert(tasks).values([
        {
          workspaceId: project.workspaceId,
          projectId: project.id,
          parentTaskId: first.id,
          title: 'Draft the approach',
          status: 'done',
          priority: 'med',
          assigneeId: pick(0),
          sortOrder: 1,
          createdBy: assigneeIds[0] as string,
          completedAt: new Date(now.getTime() - 3600_000),
        },
        {
          workspaceId: project.workspaceId,
          projectId: project.id,
          parentTaskId: first.id,
          title: 'Get a second pair of eyes',
          status: 'open',
          priority: 'low',
          assigneeId: pick(1),
          sortOrder: 2,
          createdBy: assigneeIds[0] as string,
        },
        {
          workspaceId: project.workspaceId,
          projectId: project.id,
          parentTaskId: first.id,
          title: 'Ship it',
          status: 'open',
          priority: 'high',
          assigneeId: pick(2),
          sortOrder: 3,
          createdBy: assigneeIds[0] as string,
        },
      ]);
      console.log('[demo] added 3 subtasks to the first task');
    }

    console.log('[demo] done.');
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error('[demo] failed:', err);
  process.exitCode = 1;
});
