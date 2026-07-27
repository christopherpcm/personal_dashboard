/**
 * Create the "SmartPond" project with its 4 project labels and 37 tasks.
 *
 * Titles are seeded EXACTLY as supplied; description, assignee and due date are
 * left EMPTY on purpose — the team fills those in.
 *
 * Usage (from the repo root; tsx isn't hoisted, so run it through a workspace
 * package that has it — `--filter … exec` runs with that package's dir as CWD,
 * hence the `../../`):
 *   pnpm --filter @flowtick/db exec tsx ../../scripts/seed-smartpond-labels.ts "<workspace name or id>"
 *
 * Honors DATABASE_URL; defaults to the local embedded dev DB on :5433.
 * Aborts (without writing) if a SmartPond project already exists in that
 * workspace, so a re-run can't silently create duplicates.
 */
import { createDb, createSql } from '../packages/db/src/client';
import { projectLabels, projectMembers, projects, tasks, workspaces } from '../packages/db/src/schema';
import { and, eq, ilike, isNull } from 'drizzle-orm';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/flowtick';

/** Label name -> its tasks, in the order supplied. */
const GROUPS: { label: string; color: string; tasks: string[] }[] = [
  {
    label: 'PRODUCT DEVELOPMENT',
    color: '#6366f1',
    tasks: [
      'AWS model integration (list of things to do)',
      'AWS pipeline update',
      'Kiro Automated report generation',
      'Internal review of the report/ dashboard review generation',
      'Aspen Software purchase',
      'Aspen with SQM data',
      'Aspen Implementation',
      'Aspen vs UNIQUAC',
      'Evaporation Modeling and new modelling integration',
      'Impact of Brine Depth on Modeling/Measurment',
      'Control Pond feedback implementation',
      '3 Bouy System Hardware improvement',
      'BOM for 3 Bouy + Sourcing',
      '3 bouy Manufacturing (Payment done)',
      'DYP Sonar Sensor Testing',
      'Density Meter Cleaning solution',
      'Chinese Meeting',
    ],
  },
  {
    label: 'SUR VEJO PROJECT PREP for Big Pond',
    color: '#0ea5e9',
    tasks: [
      'Drone flyover & data collection/analysis',
      'Model Review (Internal, pumping & evap)',
      'Big Pond model readiness',
      'Client meeting prep',
    ],
  },
  {
    label: 'SUR VEJO PROJECT',
    color: '#10b981',
    tasks: [
      'Regular visit',
      'Field Checklist Implementation',
      'New drone survey',
      'Internal preparation Thursday',
      'Risk Analysis',
      'Dashboard Enhancmenets',
      'MeterGroup Sensors Delivery (Jun )',
      'Sensor setup for Pan testing',
      'Upgrade the bouy seal before the deployment of big pond',
      'Scheduled Pumping data',
      'Density Meter troubleshoot',
      'Campbell Sci Ultrasonic sensor delivery',
      'Ground Station Chile manufacturing',
      'Solar & Power purchase',
      'Field Maintern',
    ],
  },
  { label: 'LOGISTICS', color: '#f59e0b', tasks: ['Future Unit Procurement'] },
];

async function main() {
  const wsArg = process.argv[2];
  if (!wsArg) {
    console.error(
      'Usage: tsx scripts/seed-smartpond-labels.ts "<workspace name or id>"\n' +
        '  e.g. … "FlowTick_PCM"',
    );
    process.exitCode = 1;
    return;
  }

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
      console.error(`No workspace matching "${wsArg}".`);
      process.exitCode = 1;
      return;
    }
    console.log(`[smartpond] workspace "${ws.name}" (${ws.id})`);

    const existing = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(eq(projects.workspaceId, ws.id), isNull(projects.deletedAt), ilike(projects.name, 'SmartPond')),
      )
      .limit(1);
    if (existing[0]) {
      console.error(
        `A SmartPond project already exists in this workspace (${existing[0].id}). ` +
          'Refusing to create a duplicate — delete or rename it first.',
      );
      process.exitCode = 1;
      return;
    }

    // Creator/lead: the workspace creator (falls back to any member).
    let ownerId = ws.createdBy;
    if (!ownerId) {
      const anyMember = await db
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(eq(projectMembers.workspaceId, ws.id))
        .limit(1);
      ownerId = anyMember[0]?.userId ?? null;
    }
    if (!ownerId) {
      console.error('Could not determine a creator/lead for the project (no workspace creator or member found).');
      process.exitCode = 1;
      return;
    }

    const [project] = await db
      .insert(projects)
      .values({
        workspaceId: ws.id,
        name: 'SmartPond',
        key: 'SPD',
        leadUserId: ownerId,
        status: 'active',
      })
      .returning();
    if (!project) throw new Error('project insert returned no row');
    console.log(`[smartpond] created project ${project.id} (lead ${ownerId})`);

    await db
      .insert(projectMembers)
      .values({ projectId: project.id, userId: ownerId, workspaceId: ws.id })
      .onConflictDoNothing();

    let sort = 0;
    let taskCount = 0;
    for (const [i, group] of GROUPS.entries()) {
      const [label] = await db
        .insert(projectLabels)
        .values({
          workspaceId: ws.id,
          projectId: project.id,
          name: group.label,
          color: group.color,
          sortOrder: i + 1,
        })
        .returning();
      if (!label) throw new Error(`label insert failed for ${group.label}`);

      const rows = group.tasks.map((title) => ({
        workspaceId: ws.id,
        projectId: project.id,
        projectLabelId: label.id,
        title,
        descriptionMd: null,
        assigneeId: null,
        dueAt: null,
        sortOrder: ++sort,
        createdBy: ownerId as string,
      }));
      await db.insert(tasks).values(rows);
      taskCount += rows.length;
      console.log(`[smartpond]   ${group.label}: ${rows.length} tasks`);
    }

    console.log(`[smartpond] done — ${GROUPS.length} labels, ${taskCount} tasks.`);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error('[smartpond] failed:', err);
  process.exitCode = 1;
});
