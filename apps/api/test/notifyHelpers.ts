/** Shared helpers for the Phase 7 (notify wave) test files. */
import { api, type ApiResponse } from './helpers';
import type { Actor } from './projectHelpers';

export interface PersonalTask {
  id: string;
  title: string;
  listId: string;
  dueAt: string | null;
  parentTaskId: string | null;
}

export async function createPersonalTaskViaApi(
  base: string,
  actor: Actor,
  ws: string,
  body: Record<string, unknown>,
): Promise<PersonalTask> {
  const res = await api(base, actor.token, 'POST', '/v1/tasks', { workspaceId: ws, body });
  if (res.status !== 201) {
    throw new Error(`create personal task failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.task;
}

export function expectStatus(res: ApiResponse, status: number): void {
  if (res.status !== status) {
    throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  }
}
