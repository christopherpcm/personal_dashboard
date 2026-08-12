/**
 * Board + move + assignment + workload (plan.md §7.2/§7.4):
 * - board grouping by the fixed status set, ordered by sort_order
 * - move endpoint: status+order change, activity row, SSE event published
 * - assignment restricted to project members + notifications row
 * - task-permission matrix on move/edit
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createSql } from '@flowtick/db';
import type { Sql } from '@flowtick/db';
import type { RunningServer } from '../src/server';
import { configureEmailService, resetEmailService } from '../src/notify/emailService';
import { api, issueTicket, SseTestClient, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  createSprintViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('sprint board (integration)', () => {
  let server: RunningServer;
  let base: string;
  let sql: Sql;
  let fx: ProjectFixture;
  let projectId: string;
  let sprintId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    sql = createSql(dbUrl);
    fx = await setupProjectFixture(base, 'brdx');
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Board project',
      key: 'BRD',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);
    const sprint = await createSprintViaApi(base, fx.lead, fx.ws, projectId, { name: 'Board S1' });
    sprintId = sprint.id;
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/sprints/${sprintId}/start`, {
      workspaceId: fx.ws,
    });
  });

  afterAll(async () => {
    await server?.close();
    await sql?.end({ timeout: 5 });
  });

  it('task creation: project member 201; outsider 404; any member may assign at create', async () => {
    const byMember = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/tasks`, {
      workspaceId: fx.ws,
      body: { title: 'member task' },
    });
    expect(byMember.status).toBe(201);
    expect(byMember.body.task.projectId).toBe(projectId);
    expect(byMember.body.task.listId).toBeNull(); // list XOR project honored
    expect(byMember.body.task.sprintId).toBeNull(); // backlog by default

    const byOutsider = await api(base, fx.outsider.token, 'POST', `/v1/projects/${projectId}/tasks`, {
      workspaceId: fx.ws,
      body: { title: 'smuggled' },
    });
    expect(byOutsider.status).toBe(404);

    // task.assign is now project-member-scoped: a plain member may assign at create
    const withAssignee = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/tasks`, {
      workspaceId: fx.ws,
      body: { title: 'assigned at create', assigneeId: fx.member.id },
    });
    expect(withAssignee.status).toBe(201);
    expect(withAssignee.body.task.assigneeId).toBe(fx.member.id);

    // assignee must still be a project member -> 400, even for the lead
    const badAssignee = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/tasks`, {
      workspaceId: fx.ws,
      body: { title: 'bad assignee', assigneeId: fx.outsider.id },
    });
    expect(badAssignee.status).toBe(400);
  });

  it('board groups tasks by the fixed status set ordered by sort_order', async () => {
    const a = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'col A',
      sprintId,
    });
    const b = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'col B',
      sprintId,
    });

    // put b before a via sortOrder patch
    const patch = await api(base, fx.lead.token, 'PATCH', `/v1/projects/${projectId}/tasks/${b.id}`, {
      workspaceId: fx.ws,
      body: { sortOrder: a.sortOrder - 1 },
    });
    expect(patch.status).toBe(200);

    const board = await api(base, fx.lead.token, 'GET', `/v1/projects/${projectId}/board`, {
      workspaceId: fx.ws,
    });
    expect(board.status).toBe(200);
    expect(board.body.sprint.id).toBe(sprintId); // defaults to the active sprint
    expect(Object.keys(board.body.columns).sort()).toEqual(
      ['open', 'in_progress', 'review', 'done', 'wontdo'].sort(),
    );
    const openIds = board.body.columns.open.map((t: { id: string }) => t.id);
    expect(openIds.indexOf(b.id)).toBeLessThan(openIds.indexOf(a.id));

    // explicit ?sprint= works too; unknown sprint -> 404
    const explicit = await api(
      base,
      fx.lead.token,
      'GET',
      `/v1/projects/${projectId}/board?sprint=${sprintId}`,
      { workspaceId: fx.ws },
    );
    expect(explicit.status).toBe(200);
    const missing = await api(
      base,
      fx.lead.token,
      'GET',
      `/v1/projects/${projectId}/board?sprint=00000000-0000-4000-8000-000000000000`,
      { workspaceId: fx.ws },
    );
    expect(missing.status).toBe(404);
  });

  it('MOVE: status+order change + activity row + SSE event published', async () => {
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'movable',
      sprintId,
      assigneeId: fx.member.id,
    });

    // listen on the workspace stream before moving
    const { ticket } = await issueTicket(base, fx.lead.token, fx.ws);
    const client = await SseTestClient.connect(`${base}/v1/events?ticket=${ticket}`);
    try {
      // the assignee (a plain member) may move their own task
      const move = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/board/move`, {
        workspaceId: fx.ws,
        body: { taskId: task.id, toStatus: 'in_progress', toSortOrder: 42.5 },
      });
      expect(move.status).toBe(200);
      expect(move.body.task.status).toBe('in_progress');
      expect(move.body.task.sortOrder).toBe(42.5);

      // SSE: a task.updated event for this task reaches subscribers
      const evt = await client.waitFor(
        (f) => f.event === 'task.updated' && (f.data ?? '').includes(task.id),
      );
      expect(evt.id).toBeDefined();

      // activity row via the project feed
      const activity = await api(base, fx.lead.token, 'GET', `/v1/projects/${projectId}/activity`, {
        workspaceId: fx.ws,
      });
      expect(activity.status).toBe(200);
      const moved = activity.body.activity.find(
        (e: { action: string; entityId: string }) =>
          e.action === 'task.moved' && e.entityId === task.id,
      );
      expect(moved).toBeDefined();
      expect(moved.actorId).toBe(fx.member.id);
      expect(moved.meta.from.status).toBe('open');
      expect(moved.meta.to.status).toBe('in_progress');
    } finally {
      client.close();
    }
  });

  it('move permissions: unrelated member 403; sprint change needs sprint.manage', async () => {
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'lead-owned',
      sprintId,
    });

    // member is neither assignee nor creator -> 403
    const denied = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/board/move`, {
      workspaceId: fx.ws,
      body: { taskId: task.id, toStatus: 'review', toSortOrder: 1 },
    });
    expect(denied.status).toBe(403);

    // assignee may change status but NOT the sprint
    await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/tasks/${task.id}/assign`, {
      workspaceId: fx.ws,
      body: { assigneeId: fx.member.id },
    });
    const sprintDenied = await api(
      base,
      fx.member.token,
      'POST',
      `/v1/projects/${projectId}/board/move`,
      {
        workspaceId: fx.ws,
        body: { taskId: task.id, toStatus: 'open', toSortOrder: 1, toSprintId: null },
      },
    );
    expect(sprintDenied.status).toBe(403);

    // the lead can move it to the backlog (sprint change)
    const toBacklog = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/board/move`, {
      workspaceId: fx.ws,
      body: { taskId: task.id, toStatus: 'open', toSortOrder: 1, toSprintId: null },
    });
    expect(toBacklog.status).toBe(200);
    expect(toBacklog.body.task.sprintId).toBeNull();

    // outsider cannot move anything (404: cannot even see the project)
    const invisible = await api(
      base,
      fx.outsider.token,
      'POST',
      `/v1/projects/${projectId}/board/move`,
      {
        workspaceId: fx.ws,
        body: { taskId: task.id, toStatus: 'done', toSortOrder: 1 },
      },
    );
    expect(invisible.status).toBe(404);
  });

  it('done transitions set completed_at; leaving done clears it', async () => {
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'completable',
      sprintId,
    });
    const done = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/board/move`, {
      workspaceId: fx.ws,
      body: { taskId: task.id, toStatus: 'done', toSortOrder: 5 },
    });
    expect(done.status).toBe(200);
    expect(done.body.task.completedAt).not.toBeNull();

    const reopened = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/board/move`, {
      workspaceId: fx.ws,
      body: { taskId: task.id, toStatus: 'open', toSortOrder: 5 },
    });
    expect(reopened.body.task.completedAt).toBeNull();
  });

  it('ASSIGNMENT: members only, notification row + activity + event for the assignee', async () => {
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'assign me',
      sprintId,
    });

    // any project member can now assign (including self-assigning)
    const memberSelfAssign = await api(
      base,
      fx.member.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/assign`,
      { workspaceId: fx.ws, body: { assigneeId: fx.member.id } },
    );
    expect(memberSelfAssign.status).toBe(200);
    expect(memberSelfAssign.body.task.assigneeId).toBe(fx.member.id);

    // lead cannot assign a non-project-member
    const nonMember = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/assign`,
      { workspaceId: fx.ws, body: { assigneeId: fx.outsider.id } },
    );
    expect(nonMember.status).toBe(400);

    // lead assigns the member -> 200 + notifications row + SSE events
    const { ticket } = await issueTicket(base, fx.member.token, fx.ws);
    const client = await SseTestClient.connect(`${base}/v1/events?ticket=${ticket}`);
    try {
      const ok = await api(
        base,
        fx.lead.token,
        'POST',
        `/v1/projects/${projectId}/tasks/${task.id}/assign`,
        { workspaceId: fx.ws, body: { assigneeId: fx.member.id } },
      );
      expect(ok.status).toBe(200);
      expect(ok.body.task.assigneeId).toBe(fx.member.id);

      await client.waitFor((f) => f.event === 'notification.created');
      await client.waitFor((f) => f.event === 'task.updated' && (f.data ?? '').includes(task.id));

      const rows = await sql`
        select user_id, type, payload from notifications
        where workspace_id = ${fx.ws} and user_id = ${fx.member.id} and type = 'task.assigned'
          and payload->>'taskId' = ${task.id}
      `;
      expect(rows.length).toBe(1);
      expect(rows[0]?.payload?.byUserId).toBe(fx.lead.id);

      const activity = await api(base, fx.lead.token, 'GET', `/v1/projects/${projectId}/activity`, {
        workspaceId: fx.ws,
      });
      const assigned = activity.body.activity.find(
        (e: { action: string; entityId: string }) =>
          e.action === 'task.assigned' && e.entityId === task.id,
      );
      expect(assigned).toBeDefined();
    } finally {
      client.close();
    }

    // self-assignment produces NO notification
    const selfAssign = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/assign`,
      { workspaceId: fx.ws, body: { assigneeId: fx.lead.id } },
    );
    expect(selfAssign.status).toBe(200);
    const selfRows = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and user_id = ${fx.lead.id} and type = 'task.assigned'
        and payload->>'taskId' = ${task.id}
    `;
    expect(selfRows.length).toBe(0);

    // unassign works and writes activity, no notification
    const unassign = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/assign`,
      { workspaceId: fx.ws, body: { assigneeId: null } },
    );
    expect(unassign.status).toBe(200);
    expect(unassign.body.task.assigneeId).toBeNull();
  });

  it('ASSIGNEES (full set): members only, added get notified, dropped primary is demoted', async () => {
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'multi-assign me',
      sprintId,
      assigneeId: fx.lead.id,
    });
    expect(task.assigneeId).toBe(fx.lead.id);

    // any project member can now call the full-set endpoint too (task.assign
    // is project-member-scoped) — no-op set here to avoid disturbing the
    // fixture state the rest of this test relies on
    const memberSets = await api(
      base,
      fx.member.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/assignees`,
      { workspaceId: fx.ws, body: { assigneeIds: [fx.lead.id] } },
    );
    expect(memberSets.status).toBe(200);
    expect(memberSets.body.task.assigneeIds).toEqual([fx.lead.id]);

    // a non-project-member in the set -> 400
    const badSet = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/assignees`,
      { workspaceId: fx.ws, body: { assigneeIds: [fx.lead.id, fx.outsider.id] } },
    );
    expect(badSet.status).toBe(400);

    // add member alongside the existing primary (lead) -> member gets notified, lead doesn't (self)
    const added = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/assignees`,
      { workspaceId: fx.ws, body: { assigneeIds: [fx.lead.id, fx.member.id] } },
    );
    expect(added.status).toBe(200);
    expect(added.body.task.assigneeId).toBe(fx.lead.id); // primary unchanged
    expect(new Set(added.body.task.assigneeIds)).toEqual(new Set([fx.lead.id, fx.member.id]));

    const memberNotified = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and user_id = ${fx.member.id} and type = 'task.assigned'
        and payload->>'taskId' = ${task.id}
    `;
    expect(memberNotified.length).toBe(1);
    const leadNotified = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and user_id = ${fx.lead.id} and type = 'task.assigned'
        and payload->>'taskId' = ${task.id}
    `;
    expect(leadNotified.length).toBe(0); // lead was already assigned before this call

    const addedActivity = await api(base, fx.lead.token, 'GET', `/v1/projects/${projectId}/activity`, {
      workspaceId: fx.ws,
    });
    const memberAssignedEntries = addedActivity.body.activity.filter(
      (e: { action: string; entityId: string; meta: { assigneeId?: string } }) =>
        e.action === 'task.assigned' && e.entityId === task.id && e.meta.assigneeId === fx.member.id,
    );
    expect(memberAssignedEntries).toHaveLength(1);

    // dropping lead from the set demotes them from primary (assigneeId -> null)
    const dropped = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/assignees`,
      { workspaceId: fx.ws, body: { assigneeIds: [fx.member.id] } },
    );
    expect(dropped.status).toBe(200);
    expect(dropped.body.task.assigneeId).toBeNull();
    expect(dropped.body.task.assigneeIds).toEqual([fx.member.id]);

    const droppedActivity = await api(base, fx.lead.token, 'GET', `/v1/projects/${projectId}/activity`, {
      workspaceId: fx.ws,
    });
    const leadUnassignedEntries = droppedActivity.body.activity.filter(
      (e: { action: string; entityId: string; meta: { assigneeId?: string } }) =>
        e.action === 'task.unassigned' && e.entityId === task.id && e.meta.assigneeId === fx.lead.id,
    );
    expect(leadUnassignedEntries).toHaveLength(1);
    // dropping is not a notification-worthy event
    const leadUnassignNotified = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and user_id = ${fx.lead.id} and type = 'task.assigned'
        and payload->>'taskId' = ${task.id}
    `;
    expect(leadUnassignNotified.length).toBe(0);
  });

  it('workload counts a shared task once per assignee, not once per task', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Shared Workload',
      key: 'SHW',
    });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);
    const sprint = await createSprintViaApi(base, fx.lead, fx.ws, project.id, { name: 'SW S1' });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/sprints/${sprint.id}/start`, {
      workspaceId: fx.ws,
    });

    const shared = await createProjectTaskViaApi(base, fx.lead, fx.ws, project.id, {
      title: 'shared task',
      sprintId: sprint.id,
      assigneeId: fx.lead.id,
      estimatePoints: 5,
    });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/tasks/${shared.id}/assignees`, {
      workspaceId: fx.ws,
      body: { assigneeIds: [fx.lead.id, fx.member.id] },
    });

    const res = await api(base, fx.member.token, 'GET', `/v1/projects/${project.id}/workload`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    const leadRow = res.body.workload.find(
      (w: { assigneeId: string | null }) => w.assigneeId === fx.lead.id,
    );
    const memberRow = res.body.workload.find(
      (w: { assigneeId: string | null }) => w.assigneeId === fx.member.id,
    );
    expect(leadRow.total).toBe(1);
    expect(leadRow.points).toBe(5);
    expect(memberRow.total).toBe(1);
    expect(memberRow.points).toBe(5);
  });

  it('move can also (re)assign in one call, with the same restrictions', async () => {
    const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'drag-assign',
      sprintId,
    });
    const res = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/board/move`, {
      workspaceId: fx.ws,
      body: {
        taskId: task.id,
        toStatus: 'in_progress',
        toSortOrder: 9,
        assigneeId: fx.member.id,
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.task.assigneeId).toBe(fx.member.id);

    const rows = await sql`
      select id from notifications
      where workspace_id = ${fx.ws} and user_id = ${fx.member.id} and type = 'task.assigned'
        and payload->>'taskId' = ${task.id}
    `;
    expect(rows.length).toBe(1);

    // member (assignee, and now a permitted assigner too) may reassign via move
    const reassign = await api(base, fx.member.token, 'POST', `/v1/projects/${projectId}/board/move`, {
      workspaceId: fx.ws,
      body: { taskId: task.id, toStatus: 'in_progress', toSortOrder: 9, assigneeId: fx.lead.id },
    });
    expect(reassign.status).toBe(200);
    expect(reassign.body.task.assigneeId).toBe(fx.lead.id);
  });

  it('sprint add/remove endpoint honors sprint.manage and validates targets', async () => {
    const task = await createProjectTaskViaApi(base, fx.member, fx.ws, projectId, {
      title: 'backlog hopper',
    });
    const denied = await api(
      base,
      fx.member.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/sprint`,
      { workspaceId: fx.ws, body: { sprintId } },
    );
    expect(denied.status).toBe(403);

    const ok = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/sprint`,
      { workspaceId: fx.ws, body: { sprintId } },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.task.sprintId).toBe(sprintId);

    const ghost = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/sprint`,
      { workspaceId: fx.ws, body: { sprintId: '00000000-0000-4000-8000-000000000000' } },
    );
    expect(ghost.status).toBe(404);

    const back = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/tasks/${task.id}/sprint`,
      { workspaceId: fx.ws, body: { sprintId: null } },
    );
    expect(back.status).toBe(200);
    expect(back.body.task.sprintId).toBeNull();
  });

  it('workload summarizes per assignee × status', async () => {
    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Workload',
      key: 'WKL',
    });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);
    const sprint = await createSprintViaApi(base, fx.lead, fx.ws, project.id, { name: 'W S1' });
    await api(base, fx.lead.token, 'POST', `/v1/projects/${project.id}/sprints/${sprint.id}/start`, {
      workspaceId: fx.ws,
    });

    await createProjectTaskViaApi(base, fx.lead, fx.ws, project.id, {
      title: 'w1',
      sprintId: sprint.id,
      assigneeId: fx.member.id,
      estimatePoints: 3,
    });
    await createProjectTaskViaApi(base, fx.lead, fx.ws, project.id, {
      title: 'w2',
      sprintId: sprint.id,
      assigneeId: fx.member.id,
      status: 'in_progress',
      estimatePoints: 2,
    });
    await createProjectTaskViaApi(base, fx.lead, fx.ws, project.id, {
      title: 'w3 unassigned',
      sprintId: sprint.id,
    });

    const res = await api(base, fx.member.token, 'GET', `/v1/projects/${project.id}/workload`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    const memberRow = res.body.workload.find(
      (w: { assigneeId: string | null }) => w.assigneeId === fx.member.id,
    );
    expect(memberRow.total).toBe(2);
    expect(memberRow.byStatus.open).toBe(1);
    expect(memberRow.byStatus.in_progress).toBe(1);
    expect(memberRow.points).toBe(5);
    const unassigned = res.body.workload.find(
      (w: { assigneeId: string | null }) => w.assigneeId === null,
    );
    expect(unassigned.total).toBe(1);
  });

  it('EMAIL: assigning to another member emails + notifies them; self-assign does neither', async () => {
    const sent: Array<{ to: string; subject: string }> = [];
    configureEmailService({
      region: 'x',
      fromAddress: 'noreply@x',
      send: async (msg) => {
        sent.push({ to: msg.to, subject: msg.subject });
        return { ok: true };
      },
    });
    try {
      const task = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
        title: 'email on assign',
        sprintId,
      });

      // lead assigns the member (another user) -> notification + email
      const ok = await api(
        base,
        fx.lead.token,
        'POST',
        `/v1/projects/${projectId}/tasks/${task.id}/assign`,
        { workspaceId: fx.ws, body: { assigneeId: fx.member.id } },
      );
      expect(ok.status).toBe(200);

      const rows = await sql`
        select id from notifications
        where workspace_id = ${fx.ws} and user_id = ${fx.member.id} and type = 'task.assigned'
          and payload->>'taskId' = ${task.id}
      `;
      expect(rows.length).toBe(1);
      expect(sent.filter((m) => m.to === fx.member.email)).toHaveLength(1);

      // self-assign (assignee === actor) -> neither notification nor email
      const before = sent.length;
      const selfAssign = await api(
        base,
        fx.lead.token,
        'POST',
        `/v1/projects/${projectId}/tasks/${task.id}/assign`,
        { workspaceId: fx.ws, body: { assigneeId: fx.lead.id } },
      );
      expect(selfAssign.status).toBe(200);
      const selfRows = await sql`
        select id from notifications
        where workspace_id = ${fx.ws} and user_id = ${fx.lead.id} and type = 'task.assigned'
          and payload->>'taskId' = ${task.id}
      `;
      expect(selfRows.length).toBe(0);
      expect(sent.length).toBe(before);
    } finally {
      resetEmailService();
    }
  });
});
