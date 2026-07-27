/**
 * Phase 6 endpoint tests (plan.md §9/§12): /v1/stats/personal,
 * /v1/stats/refresh, /v1/projects/:id/kpis — driven end-to-end through the
 * live API (dev login, real Postgres), asserting tenant isolation, personal
 * privacy, project-member gating, and that board moves feed the KPIs.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, devLogin, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  createSprintViaApi,
  expectEnvelope,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');
const dayKey = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

describe.skipIf(!dbUrl)('/v1/stats + /v1/projects/:id/kpis', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  let projectId: string;
  let sprintId: string;
  let doneTaskId: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'stats');

    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Stats Project',
      key: 'STAT',
    });
    projectId = project.id;
    await addMemberViaApi(base, fx.lead, fx.ws, projectId, fx.member.id);

    const sprint = await createSprintViaApi(base, fx.lead, fx.ws, projectId, {
      name: 'KPI Sprint',
      startDate: dayKey(-3),
      endDate: dayKey(3),
    });
    sprintId = sprint.id;
    const started = await api(
      base,
      fx.lead.token,
      'POST',
      `/v1/projects/${projectId}/sprints/${sprintId}/start`,
      { workspaceId: fx.ws, body: {} },
    );
    expect(started.status).toBe(200);

    const t1 = await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'KPI task 1',
      sprintId,
      estimatePoints: 5,
      assigneeId: fx.member.id,
    });
    doneTaskId = t1.id;
    await createProjectTaskViaApi(base, fx.lead, fx.ws, projectId, {
      title: 'KPI task 2',
      sprintId,
      estimatePoints: 3,
    });

    // real board moves -> real activity_log transitions (open -> in_progress -> done)
    for (const toStatus of ['in_progress', 'done'] as const) {
      const moved = await api(base, fx.lead.token, 'POST', `/v1/projects/${projectId}/board/move`, {
        workspaceId: fx.ws,
        body: { taskId: doneTaskId, toStatus, toSortOrder: 1 },
      });
      expect(moved.status).toBe(200);
    }
  });

  afterAll(async () => {
    await server?.close();
  });

  // -------------------------------------------------------------------------
  // Project KPIs
  // -------------------------------------------------------------------------

  it('returns sprint-scoped KPIs computed from board activity', async () => {
    const res = await api(base, fx.member.token, 'GET', `/v1/projects/${projectId}/kpis`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    const kpis = res.body.kpis;

    expect(kpis.projectId).toBe(projectId);
    expect(kpis.sprint.id).toBe(sprintId);
    expect(kpis.burndown).toHaveLength(7); // -3d .. +3d inclusive
    expect(kpis.burndown[0].idealPoints).toBe(8);
    // today: task1 (5pt) done -> 3 points remain
    const today = kpis.burndown.find((p: { date: string }) => p.date === dayKey(0));
    expect(today.remainingPoints).toBe(3);
    expect(today.remainingTasks).toBe(1);
    // future days carry ideal only
    expect(kpis.burndown[6].remainingPoints).toBeNull();

    expect(kpis.scope).toMatchObject({ totalTasks: 2, totalPoints: 8 });
    expect(kpis.cycleTime.count).toBe(1); // task1 passed through in_progress
    expect(kpis.leadTime.count).toBe(1);
    expect(kpis.throughput.reduce((a: number, t: { count: number }) => a + t.count, 0)).toBe(1);
    expect(kpis.cfd.length).toBeGreaterThan(0);
    const lastCfd = kpis.cfd[kpis.cfd.length - 1];
    expect(lastCfd.done).toBe(1);
    expect(lastCfd.open).toBe(1);

    const memberRow = kpis.assigneeStatus.find(
      (r: { assigneeId: string | null }) => r.assigneeId === fx.member.id,
    );
    expect(memberRow.byStatus.done).toBe(1);
  });

  it('supports an explicit ?sprint= and rejects unknown sprints', async () => {
    const ok = await api(
      base,
      fx.member.token,
      'GET',
      `/v1/projects/${projectId}/kpis?sprint=${sprintId}`,
      { workspaceId: fx.ws },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.kpis.sprint.id).toBe(sprintId);

    const missing = await api(
      base,
      fx.member.token,
      'GET',
      `/v1/projects/${projectId}/kpis?sprint=00000000-0000-4000-8000-000000000000`,
      { workspaceId: fx.ws },
    );
    expectEnvelope(missing, 404, 'not_found');
  });

  it('project KPIs are member-gated: outsider gets 404, cross-tenant gets 403', async () => {
    const outsider = await api(base, fx.outsider.token, 'GET', `/v1/projects/${projectId}/kpis`, {
      workspaceId: fx.ws,
    });
    expectEnvelope(outsider, 404, 'not_found');

    // a user from a different workspace, presenting fx.ws -> the isolation gate
    const strangerToken = await devLogin(base, 'stats-stranger@flowtick.dev');
    await createWorkspaceViaApi(base, strangerToken, 'Stranger WS');
    const cross = await api(base, strangerToken, 'GET', `/v1/projects/${projectId}/kpis`, {
      workspaceId: fx.ws,
    });
    expectEnvelope(cross, 403, 'forbidden');
  });

  // -------------------------------------------------------------------------
  // Personal stats
  // -------------------------------------------------------------------------

  it('personal stats count the caller’s completions (and only theirs)', async () => {
    const created = await api(base, fx.member.token, 'POST', '/v1/tasks', {
      workspaceId: fx.ws,
      body: { title: 'My personal task' },
    });
    expect(created.status).toBe(201);
    const completed = await api(
      base,
      fx.member.token,
      'POST',
      `/v1/tasks/${created.body.task.id}/complete`,
      { workspaceId: fx.ws },
    );
    expect(completed.status).toBe(200);

    const res = await api(base, fx.member.token, 'GET', '/v1/stats/personal', {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    const stats = res.body.stats;
    // personal task + the assigned project task completed on the board = 2
    expect(stats.tasks.completed).toBe(2);
    expect(stats.tasks.perDay.reduce((a: number, p: { completed: number }) => a + p.completed, 0)).toBe(2);
    expect(stats.tasks.aging).toHaveLength(5);
    expect(stats.achievementScore).toBeGreaterThanOrEqual(0);

    // another member sees none of it (personal privacy)
    const other = await api(base, fx.outsider.token, 'GET', '/v1/stats/personal', {
      workspaceId: fx.ws,
    });
    expect(other.status).toBe(200);
    expect(other.body.stats.tasks.completed).toBe(0);
  });

  it('rejects an inverted range', async () => {
    const res = await api(
      base,
      fx.member.token,
      'GET',
      '/v1/stats/personal?from=2026-07-05T00:00:00Z&to=2026-07-01T00:00:00Z',
      { workspaceId: fx.ws },
    );
    expectEnvelope(res, 400, 'invalid_request');
  });

  it('personal stats are tenant-isolated (403 without membership)', async () => {
    const strangerToken = await devLogin(base, 'stats-stranger2@flowtick.dev');
    const res = await api(base, strangerToken, 'GET', '/v1/stats/personal', {
      workspaceId: fx.ws,
    });
    expectEnvelope(res, 403, 'forbidden');
  });

  // -------------------------------------------------------------------------
  // On-demand rollup refresh
  // -------------------------------------------------------------------------

  it('POST /v1/stats/refresh is admin-only (audit L-2)', async () => {
    // A workspace-wide recompute is an administrative action; a plain member
    // asking for one is a 403, not a 200.
    const asMember = await api(base, fx.member.token, 'POST', '/v1/stats/refresh', {
      workspaceId: fx.ws,
    });
    expectEnvelope(asMember, 403, 'forbidden');
  });

  it('POST /v1/stats/refresh recomputes rollups and dashboards see the cache', async () => {
    const refresh = await api(base, fx.admin.token, 'POST', '/v1/stats/refresh', {
      workspaceId: fx.ws,
    });
    expect(refresh.status).toBe(200);
    expect(refresh.body.refreshed).toBe(true);
    expect(refresh.body.written).toBeGreaterThan(0);

    const personal = await api(base, fx.member.token, 'GET', '/v1/stats/personal', {
      workspaceId: fx.ws,
    });
    expect(personal.body.stats.cached.computedAt).not.toBeNull();
    expect(personal.body.stats.cached.metrics.tasks_completed).toBe(2);

    const kpis = await api(base, fx.member.token, 'GET', `/v1/projects/${projectId}/kpis`, {
      workspaceId: fx.ws,
    });
    expect(kpis.body.kpis.cached.computedAt).not.toBeNull();
    expect(kpis.body.kpis.cached.metrics.overdue_count).toBe(0);
  });
});
