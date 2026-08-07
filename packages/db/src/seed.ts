/**
 * Seed data (plan.md §13): demo workspace, 2 users, inbox lists, sample
 * tasks, 1 project + sprint. Idempotent: skips when a workspace already
 * exists unless `force` is set.
 */
import { v4 as uuidv4 } from 'uuid';
import type { Db } from './client';
import { devSubForEmail } from './dev-identity';
import { acceptOpenInvites, createWorkspace, upsertUserFromClaims } from './bootstrap';
import {
  invites,
  lists,
  projectMembers,
  projects,
  sprints,
  taskAssignees,
  tasks,
  workspaces,
} from './schema';
import { and, eq } from 'drizzle-orm';

export const SEED_USERS = {
  alice: { email: 'alice@flowtick.dev', name: 'Alice Doe' },
  bob: { email: 'bob@flowtick.dev', name: 'Bob Ray' },
} as const;

export interface SeedResult {
  seeded: boolean;
  workspaceId?: string;
}

export async function seed(db: Db, opts: { force?: boolean } = {}): Promise<SeedResult> {
  const existing = await db.select({ id: workspaces.id }).from(workspaces).limit(1);
  if (existing.length > 0 && !opts.force) {
    return { seeded: false, workspaceId: existing[0]?.id };
  }

  // --- users (same sub derivation as dev-login, so tokens match) ----------
  const alice = await upsertUserFromClaims(db, {
    sub: devSubForEmail(SEED_USERS.alice.email),
    email: SEED_USERS.alice.email,
    name: SEED_USERS.alice.name,
  });
  const bob = await upsertUserFromClaims(db, {
    sub: devSubForEmail(SEED_USERS.bob.email),
    email: SEED_USERS.bob.email,
    name: SEED_USERS.bob.name,
  });

  // --- workspace: alice = global_admin + Inbox auto-created ---------------
  const workspace = await createWorkspace(db, 'FlowTick Demo', alice.id);

  // bob joins via the invite path (exercises the login side effect).
  await db.insert(invites).values({
    workspaceId: workspace.id,
    email: bob.email,
    role: 'member',
    invitedBy: alice.id,
  });
  await acceptOpenInvites(db, bob.id, bob.email);

  // --- personal sample tasks in Alice's inbox ------------------------------
  const inboxRows = await db
    .select()
    .from(lists)
    .where(
      and(
        eq(lists.workspaceId, workspace.id),
        eq(lists.ownerUserId, alice.id),
        eq(lists.isInbox, true),
      ),
    )
    .limit(1);
  const aliceInbox = inboxRows[0];
  if (!aliceInbox) throw new Error('seed: alice inbox missing');

  const day = 24 * 60 * 60 * 1000;
  await db.insert(tasks).values([
    {
      id: uuidv4(),
      workspaceId: workspace.id,
      listId: aliceInbox.id,
      title: 'Pay rent',
      priority: 'high',
      dueAt: new Date(Date.now() + day),
      tz: 'UTC',
      sortOrder: 1,
      createdBy: alice.id,
    },
    {
      id: uuidv4(),
      workspaceId: workspace.id,
      listId: aliceInbox.id,
      title: 'Read plan.md',
      priority: 'med',
      sortOrder: 2,
      createdBy: alice.id,
    },
    {
      id: uuidv4(),
      workspaceId: workspace.id,
      listId: aliceInbox.id,
      title: 'Water the plants',
      priority: 'none',
      recurrenceRrule: 'FREQ=WEEKLY;BYDAY=MO',
      sortOrder: 3,
      createdBy: alice.id,
    },
  ]);

  // --- project + sprint -----------------------------------------------------
  const projectRows = await db
    .insert(projects)
    .values({
      workspaceId: workspace.id,
      name: 'Website Revamp',
      key: 'WEB',
      description: 'Demo project seeded for local development.',
      leadUserId: alice.id,
      color: '#6366F1',
    })
    .returning();
  const project = projectRows[0];
  if (!project) throw new Error('seed: project insert failed');

  await db.insert(projectMembers).values([
    { projectId: project.id, userId: alice.id, workspaceId: workspace.id },
    { projectId: project.id, userId: bob.id, workspaceId: workspace.id },
  ]);

  const sprintRows = await db
    .insert(sprints)
    .values({
      workspaceId: workspace.id,
      projectId: project.id,
      name: 'Sprint 1',
      goal: 'Walking skeleton',
      startDate: new Date().toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 14 * day).toISOString().slice(0, 10),
      status: 'active',
    })
    .returning();
  const sprint = sprintRows[0];
  if (!sprint) throw new Error('seed: sprint insert failed');

  const seededTasks = await db
    .insert(tasks)
    .values([
      {
        workspaceId: workspace.id,
        projectId: project.id,
        sprintId: sprint.id,
        title: 'Design landing page',
        status: 'in_progress',
        priority: 'high',
        assigneeId: alice.id,
        estimatePoints: 3,
        sortOrder: 1,
        createdBy: alice.id,
      },
      {
        workspaceId: workspace.id,
        projectId: project.id,
        sprintId: sprint.id,
        title: 'Set up CI pipeline',
        status: 'open',
        priority: 'med',
        assigneeId: bob.id,
        estimatePoints: 2,
        sortOrder: 2,
        createdBy: alice.id,
      },
      {
        workspaceId: workspace.id,
        projectId: project.id,
        sprintId: sprint.id,
        title: 'Write API docs',
        status: 'open',
        priority: 'low',
        sortOrder: 3,
        createdBy: alice.id,
      },
    ])
    .returning();

  // Keep the task_assignees invariant: primary assignee is always a member
  // of the full assignee set (see projectsDb.ts setPrimaryAssignee).
  const assigneeRows = seededTasks
    .filter((t) => t.assigneeId)
    .map((t) => ({ taskId: t.id, userId: t.assigneeId as string, workspaceId: workspace.id }));
  if (assigneeRows.length > 0) {
    await db.insert(taskAssignees).values(assigneeRows);
  }

  return { seeded: true, workspaceId: workspace.id };
}
