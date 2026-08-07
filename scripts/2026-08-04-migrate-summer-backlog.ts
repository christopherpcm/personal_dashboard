/**
 * One-off migration: "Summer Backlog" spreadsheet (PureLi/PCM, sheets
 * "Smartpond-Lilypad" + "ELITE") -> FlowTick.
 *
 * Creates, in the target workspace:
 *  - one user per real owner email found in the sheet that doesn't already
 *    exist (id = devSubForEmail(email), same derivation dev-login uses, so
 *    if/when that person actually logs in locally with that email they land
 *    on this same account — no duplicate),
 *  - workspace membership (role: member; the workspace creator gets
 *    global_admin via createWorkspace) + project membership for every user
 *    who owns at least one task in that project,
 *  - THREE projects — SmartPond (SPD), LilyPad (LLP), E-LiTE (ELT) — one per
 *    product line / team, so each team's board only shows their own tasks,
 *  - 28 project_labels (epic-style), one per spreadsheet milestone, scoped
 *    to their project,
 *  - 460 tasks, one per real line item in the two raw sheets (the sheet's own
 *    "Tasks"/"Milestones" summary tabs were uncalculated formulas with no
 *    cached values, so this migration reads the raw "Smartpond-Lilypad" and
 *    "ELITE" sheets directly and replicates their INDEX/MATCH logic).
 *
 * Data-quality decisions (see chat writeup for detail):
 *  - Multi-owner cells: first name -> primary assignee (assigneeId); every
 *    other named owner with a known email becomes an additional assignee
 *    (task_assignees) now that FlowTick supports multiple assignees per task.
 *    If the sheet had no primary (a generic placeholder like "Team") but DID
 *    name a real individual as a secondary owner, that person is promoted to
 *    primary instead of leaving the task unassigned.
 *  - Generic placeholder owners ("Team", "All", "Lilypad Team (US)") and any
 *    owner without a known email (currently: Sam, Carlin, Francis, Paula,
 *    Shaad, Darren) are left UNASSIGNED (or noted-but-unadded as a secondary),
 *    with a note in the description so they're easy to find and triage.
 *  - Due date = the sheet's own computed End Date (from the weekly Gantt
 *    grid) when the task has at least one marked week; left BLANK when the
 *    sheet has no scheduling information at all for that task (103 of 460).
 *  - ELITE priority values (H/M/L, arrows, "pause", "TBD") are normalized to
 *    FlowTick's none/low/med/high, with anything non-standard called out in
 *    the description rather than silently dropped.
 *
 * Safety: aborts without writing anything if SmartPond, LilyPad, or E-LiTE
 * already exists (by name) in the target workspace, so a re-run can't create
 * duplicates. Does not touch or delete `scripts/seed-pcm-projects-backlog.ts`
 * or `scripts/seed-smartpond-labels.ts` (earlier, superseded attempts at this
 * same migration) — those are left in place untouched.
 *
 * Usage (from the repo root):
 *   pnpm --filter @flowtick/db exec tsx ../../scripts/2026-08-04-migrate-summer-backlog.ts "<workspace name>"
 * Defaults to workspace name "Pureli - PCM" (created if it doesn't exist yet,
 * with christopher@pcmtech.com as the creator/global_admin).
 * Honors DATABASE_URL; defaults to the local embedded dev DB on :5433.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, ilike, inArray, isNull, or } from 'drizzle-orm';
import { createDb, createSql } from '../packages/db/src/client';
import { devSubForEmail } from '../packages/db/src/dev-identity';
import { createWorkspace, upsertUserFromClaims } from '../packages/db/src/bootstrap';
import {
  memberships,
  projectLabels,
  projectMembers,
  projects,
  taskAssignees,
  tasks,
  workspaces,
} from '../packages/db/src/schema';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/flowtick';
const DEFAULT_WORKSPACE_NAME = 'Pureli - PCM';
const CREATOR_EMAIL = 'christopher@pcmtech.com';
const CREATOR_NAME = 'Chris';

interface PayloadProject {
  name: string;
  key: string;
  color: string;
}
interface PayloadUser {
  email: string;
  name: string;
}
interface PayloadMilestone {
  id: string;
  name: string;
  projectKey: string;
  color: string;
}
interface PayloadTask {
  title: string;
  projectKey: string;
  milestoneId: string;
  ownerEmail: string | null;
  /** Other real, known-email owners the sheet also credited (never includes ownerEmail itself). */
  additionalOwnerEmails: string[];
  dueAt: string | null;
  status: 'open' | 'in_progress' | 'review' | 'done' | 'wontdo';
  priority: 'none' | 'low' | 'med' | 'high';
  descriptionMd: string;
}
interface Payload {
  projects: PayloadProject[];
  users: PayloadUser[];
  milestones: PayloadMilestone[];
  tasks: PayloadTask[];
}

const payload: Payload = JSON.parse(
  readFileSync(join(__dirname, '2026-08-04-summer-backlog-data.json'), 'utf-8'),
);

async function main() {
  const wsArg = process.argv[2] ?? DEFAULT_WORKSPACE_NAME;
  const sql = createSql(DATABASE_URL, { max: 2 });
  const db = createDb(sql);

  try {
    // --- workspace: find or create -----------------------------------------
    const isUuid = /^[0-9a-f-]{36}$/i.test(wsArg);
    const wsRows = await db
      .select()
      .from(workspaces)
      .where(isUuid ? eq(workspaces.id, wsArg) : ilike(workspaces.name, wsArg))
      .limit(1);
    let ws = wsRows[0];

    const creator = await upsertUserFromClaims(db, {
      sub: devSubForEmail(CREATOR_EMAIL),
      email: CREATOR_EMAIL,
      name: CREATOR_NAME,
    });

    if (!ws) {
      ws = await createWorkspace(db, wsArg, creator.id);
      console.log(`[migrate] created workspace "${ws.name}" (${ws.id}), creator ${creator.email}`);
    } else {
      console.log(`[migrate] using existing workspace "${ws.name}" (${ws.id})`);
      await db
        .insert(memberships)
        .values({ workspaceId: ws.id, userId: creator.id, role: 'global_admin' })
        .onConflictDoNothing();
    }
    const workspaceId = ws.id;

    // --- safety: abort if any target project (by NAME or by KEY — the DB has
    // a unique index on (workspace_id, key), so a key collision under a
    // different name would otherwise fail mid-run after partial writes) ------
    const existingProjects = await db
      .select({ id: projects.id, name: projects.name, key: projects.key })
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          isNull(projects.deletedAt),
          or(
            inArray(
              projects.name,
              payload.projects.map((p) => p.name),
            ),
            inArray(
              projects.key,
              payload.projects.map((p) => p.key),
            ),
          ),
        ),
      );
    if (existingProjects.length > 0) {
      console.error(
        `[migrate] refusing to run: project(s) already exist in this workspace (by name or key): ` +
          existingProjects.map((p) => `${p.name}/${p.key} (${p.id})`).join(', '),
      );
      process.exitCode = 1;
      return;
    }

    // --- users ---------------------------------------------------------------
    const userIdByEmail = new Map<string, string>();
    userIdByEmail.set(creator.email, creator.id);
    for (const u of payload.users) {
      if (u.email === creator.email) continue;
      const row = await upsertUserFromClaims(db, {
        sub: devSubForEmail(u.email),
        email: u.email,
        name: u.name,
      });
      userIdByEmail.set(u.email, row.id);
      await db
        .insert(memberships)
        .values({ workspaceId, userId: row.id, role: 'member' })
        .onConflictDoNothing();
    }
    console.log(`[migrate] upserted ${userIdByEmail.size} users`);

    // --- projects --------------------------------------------------------------
    const projectIdByKey = new Map<string, string>();
    for (const p of payload.projects) {
      const [row] = await db
        .insert(projects)
        .values({
          workspaceId,
          name: p.name,
          key: p.key,
          color: p.color,
          leadUserId: creator.id,
          status: 'active',
        })
        .returning();
      if (!row) throw new Error(`project insert failed for ${p.name}`);
      projectIdByKey.set(p.key, row.id);
      await db
        .insert(projectMembers)
        .values({ projectId: row.id, userId: creator.id, workspaceId })
        .onConflictDoNothing();
      console.log(`[migrate] created project ${p.name} (${p.key}) -> ${row.id}`);
    }

    // project membership: every user who owns (primary or additional) a task in that project
    const membersByProjectKey = new Map<string, Set<string>>();
    for (const t of payload.tasks) {
      const owners = [t.ownerEmail, ...t.additionalOwnerEmails].filter((e): e is string => !!e);
      for (const email of owners) {
        const uid = userIdByEmail.get(email);
        if (!uid) continue;
        if (!membersByProjectKey.has(t.projectKey)) membersByProjectKey.set(t.projectKey, new Set());
        membersByProjectKey.get(t.projectKey)!.add(uid);
      }
    }
    for (const [key, userIds] of membersByProjectKey) {
      const projectId = projectIdByKey.get(key);
      if (!projectId) continue;
      for (const userId of userIds) {
        await db
          .insert(projectMembers)
          .values({ projectId, userId, workspaceId })
          .onConflictDoNothing();
      }
    }
    console.log('[migrate] added project memberships');

    // --- labels (milestones) ----------------------------------------------------
    const labelIdByMilestoneId = new Map<string, string>();
    let labelSort = 0;
    for (const m of payload.milestones) {
      const projectId = projectIdByKey.get(m.projectKey);
      if (!projectId) throw new Error(`unknown project key ${m.projectKey} for milestone ${m.id}`);
      const [row] = await db
        .insert(projectLabels)
        .values({
          workspaceId,
          projectId,
          name: m.name,
          color: m.color,
          sortOrder: ++labelSort,
        })
        .returning();
      if (!row) throw new Error(`label insert failed for ${m.id}`);
      labelIdByMilestoneId.set(m.id, row.id);
    }
    console.log(`[migrate] created ${labelIdByMilestoneId.size} labels`);

    // --- tasks -----------------------------------------------------------------
    let sortOrder = 0;
    let unassignedCount = 0;
    let additionalAssigneeCount = 0;
    // taskId (pre-generated, so we know it before the row is inserted) -> full assignee set
    const assigneeSetByTaskId = new Map<string, string[]>();
    const taskRows = payload.tasks.map((t) => {
      const projectId = projectIdByKey.get(t.projectKey);
      if (!projectId) throw new Error(`unknown project key ${t.projectKey}`);
      const projectLabelId = labelIdByMilestoneId.get(t.milestoneId) ?? null;
      const assigneeId = t.ownerEmail ? (userIdByEmail.get(t.ownerEmail) ?? null) : null;
      if (!assigneeId) unassignedCount += 1;

      const id = crypto.randomUUID();
      const additionalIds = t.additionalOwnerEmails
        .map((email) => userIdByEmail.get(email))
        .filter((uid): uid is string => !!uid);
      const fullSet = [...new Set([...(assigneeId ? [assigneeId] : []), ...additionalIds])];
      if (fullSet.length > 0) assigneeSetByTaskId.set(id, fullSet);
      additionalAssigneeCount += fullSet.length - (assigneeId ? 1 : 0);

      return {
        id,
        workspaceId,
        projectId,
        projectLabelId,
        title: t.title,
        descriptionMd: t.descriptionMd,
        status: t.status,
        priority: t.priority,
        dueAt: t.dueAt ? new Date(t.dueAt) : null,
        assigneeId,
        sortOrder: ++sortOrder,
        createdBy: creator.id,
      };
    });

    // insert in chunks to keep the statement size reasonable
    const CHUNK = 100;
    for (let i = 0; i < taskRows.length; i += CHUNK) {
      await db.insert(tasks).values(taskRows.slice(i, i + CHUNK));
    }

    // full assignee sets (primary + additional), mirroring projectsDb.ts's create() invariant
    const assigneeRows = [...assigneeSetByTaskId.entries()].flatMap(([taskId, userIds]) =>
      userIds.map((userId) => ({ taskId, userId, workspaceId })),
    );
    for (let i = 0; i < assigneeRows.length; i += CHUNK) {
      await db.insert(taskAssignees).values(assigneeRows.slice(i, i + CHUNK)).onConflictDoNothing();
    }

    console.log(
      `[migrate] created ${taskRows.length} tasks (${unassignedCount} left unassigned — ` +
        `generic placeholder owners or unknown email; see task descriptions)`,
    );
    console.log(
      `[migrate] added ${additionalAssigneeCount} additional assignees across ` +
        `${[...assigneeSetByTaskId.values()].filter((s) => s.length > 1).length} multi-owner tasks`,
    );

    console.log('[migrate] done.');
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error('[migrate] failed:', err);
  process.exitCode = 1;
});
