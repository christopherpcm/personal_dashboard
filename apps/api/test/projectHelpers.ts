/**
 * Shared setup for the Phase 4 (projects/sprints/board/collab) test files.
 * Creates one workspace with the four canonical actors of the role matrix:
 *
 *   admin    — global_admin (workspace creator)
 *   lead     — project_admin (leads projects they create)
 *   member   — member, added to projects under test
 *   outsider — member of the WORKSPACE but never of any project
 */
import { api, createWorkspaceViaApi, devLogin, type ApiResponse } from './helpers';

export interface Actor {
  token: string;
  id: string;
  email: string;
}

export interface ProjectFixture {
  ws: string;
  admin: Actor;
  lead: Actor;
  member: Actor;
  outsider: Actor;
}

async function actorFor(base: string, email: string, displayName: string): Promise<Actor> {
  const token = await devLogin(base, email, displayName);
  const me = await api(base, token, 'GET', '/v1/me');
  if (me.status !== 200) throw new Error(`GET /v1/me failed: ${me.status}`);
  return { token, id: me.body.user.id as string, email };
}

export async function setupProjectFixture(base: string, prefix: string): Promise<ProjectFixture> {
  const admin = await actorFor(base, `${prefix}-admin@flowtick.dev`, `${prefix} Admin`);
  const ws = await createWorkspaceViaApi(base, admin.token, `${prefix} workspace`);

  const roles: Array<['lead' | 'member' | 'outsider', string]> = [
    ['lead', 'project_admin'],
    ['member', 'member'],
    ['outsider', 'member'],
  ];
  const actors: Partial<Record<'lead' | 'member' | 'outsider', Actor>> = {};
  for (const [who, role] of roles) {
    const email = `${prefix}-${who}@flowtick.dev`;
    const invite = await api(base, admin.token, 'POST', `/v1/workspaces/${ws}/invites`, {
      workspaceId: ws,
      body: { email, role },
    });
    if (invite.status !== 201) throw new Error(`invite ${who} failed: ${invite.status}`);
    // logging in (any authenticated request) accepts the invite
    actors[who] = await actorFor(base, email, `${prefix} ${who}`);
  }

  return {
    ws,
    admin,
    lead: actors.lead as Actor,
    member: actors.member as Actor,
    outsider: actors.outsider as Actor,
  };
}

export async function createProjectViaApi(
  base: string,
  actor: Actor,
  ws: string,
  body: Record<string, unknown>,
): Promise<{ id: string; key: string; leadUserId: string }> {
  const res = await api(base, actor.token, 'POST', '/v1/projects', { workspaceId: ws, body });
  if (res.status !== 201) {
    throw new Error(`create project failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.project;
}

export async function addMemberViaApi(
  base: string,
  actor: Actor,
  ws: string,
  projectId: string,
  userId: string,
): Promise<void> {
  const res = await api(base, actor.token, 'POST', `/v1/projects/${projectId}/members`, {
    workspaceId: ws,
    body: { userId },
  });
  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`add member failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
}

export async function createSprintViaApi(
  base: string,
  actor: Actor,
  ws: string,
  projectId: string,
  body: Record<string, unknown>,
): Promise<{ id: string; status: string; name: string }> {
  const res = await api(base, actor.token, 'POST', `/v1/projects/${projectId}/sprints`, {
    workspaceId: ws,
    body,
  });
  if (res.status !== 201) {
    throw new Error(`create sprint failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.sprint;
}

export async function createProjectTaskViaApi(
  base: string,
  actor: Actor,
  ws: string,
  projectId: string,
  body: Record<string, unknown>,
): Promise<{
  id: string;
  status: string;
  sortOrder: number;
  sprintId: string | null;
  assigneeId: string | null;
  assigneeIds: string[];
}> {
  const res = await api(base, actor.token, 'POST', `/v1/projects/${projectId}/tasks`, {
    workspaceId: ws,
    body,
  });
  if (res.status !== 201) {
    throw new Error(`create project task failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.task;
}

export function expectEnvelope(res: ApiResponse, status: number, code: string): void {
  if (res.status !== status || res.body?.error?.code !== code) {
    throw new Error(
      `expected ${status}/${code}, got ${res.status}/${JSON.stringify(res.body)}`,
    );
  }
}
