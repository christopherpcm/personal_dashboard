/**
 * GET /v1/tasks/:id/time-spent integration tests (Wave 3 data-features):
 * sums the CALLER's own focus-record durations on a task, visibility-guarded
 * (a task the caller cannot see is a 404), owner-private, tenant-isolated.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RunningServer } from '../src/server';
import { api, createWorkspaceViaApi, startTestServer } from './helpers';
import {
  addMemberViaApi,
  createProjectTaskViaApi,
  createProjectViaApi,
  setupProjectFixture,
  type ProjectFixture,
} from './projectHelpers';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('task time-spent (integration)', () => {
  let server: RunningServer;
  let base: string;
  let fx: ProjectFixture;
  let sharedTaskId: string;
  let personalTaskId: string;
  let foreignWs: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    fx = await setupProjectFixture(base, 'tspent');

    const project = await createProjectViaApi(base, fx.lead, fx.ws, {
      name: 'Time Project',
      key: 'TIM',
    });
    await addMemberViaApi(base, fx.lead, fx.ws, project.id, fx.member.id);
    const shared = await createProjectTaskViaApi(base, fx.lead, fx.ws, project.id, {
      title: 'Shared task',
      assigneeId: fx.member.id,
    });
    sharedTaskId = shared.id;

    // Member logs two focus sessions on the shared task (2400s total).
    for (const s of [
      { durationSec: 1500, startedAt: '2026-07-06T10:00:00Z' },
      { durationSec: 900, startedAt: '2026-07-06T11:00:00Z' },
    ]) {
      const res = await api(base, fx.member.token, 'POST', '/v1/focus', {
        workspaceId: fx.ws,
        body: { type: 'pomo', completed: true, taskId: sharedTaskId, ...s },
      });
      expect(res.status).toBe(201);
    }

    const personal = await api(base, fx.member.token, 'POST', '/v1/tasks', {
      workspaceId: fx.ws,
      body: { title: 'Untracked personal' },
    });
    personalTaskId = personal.body.task.id;

    foreignWs = await createWorkspaceViaApi(base, fx.admin.token, 'TSpent Foreign');
  });

  afterAll(async () => {
    await server?.close();
  });

  it('sums the caller own focus time and session count', async () => {
    const res = await api(base, fx.member.token, 'GET', `/v1/tasks/${sharedTaskId}/time-spent`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    expect(res.body.timeSpent).toEqual({ totalSec: 2400, sessions: 2 });
  });

  it('is owner-private: a different visible caller sees their own (zero) time', async () => {
    // global_admin can SEE every project task, but logged no focus on it.
    const res = await api(base, fx.admin.token, 'GET', `/v1/tasks/${sharedTaskId}/time-spent`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    expect(res.body.timeSpent).toEqual({ totalSec: 0, sessions: 0 });
  });

  it('returns zeros for a visible task with no focus records', async () => {
    const res = await api(base, fx.member.token, 'GET', `/v1/tasks/${personalTaskId}/time-spent`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(200);
    expect(res.body.timeSpent).toEqual({ totalSec: 0, sessions: 0 });
  });

  it('VISIBILITY: a task the caller cannot see is a 404', async () => {
    // outsider is a workspace member but not a project member -> cannot see it.
    const res = await api(base, fx.outsider.token, 'GET', `/v1/tasks/${sharedTaskId}/time-spent`, {
      workspaceId: fx.ws,
    });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it('TENANT ISOLATION: foreign X-Workspace-Id -> 403', async () => {
    const res = await api(base, fx.member.token, 'GET', `/v1/tasks/${sharedTaskId}/time-spent`, {
      workspaceId: foreignWs,
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });
});
