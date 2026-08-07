/**
 * Shared helpers for the /v1/projects route family.
 *
 * Visibility rule (plan.md §4/§5): a project that the caller cannot view is
 * indistinguishable from a nonexistent one -> 404. Permission failures on a
 * VISIBLE project -> 403.
 */
import type { Context } from 'hono';
import { can, type PermissionAction, type ResourceContext } from '@flowtick/shared';
import {
  projectsScope,
  type ProjectRow,
  type ProjectsScope,
  type TaskViewEntry,
} from '@flowtick/db';
import { ApiError } from '../../errors';
import type { AppDeps, AppEnv } from '../../types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Malformed entity ids are indistinguishable from absent ones. */
export function assertUuid(id: string, what = 'Resource'): string {
  if (!UUID_RE.test(id)) {
    throw new ApiError(404, 'not_found', `${what} not found`);
  }
  return id;
}

export type AppContext = Context<AppEnv>;

/** Per-request, workspace-scoped project query layer. */
export function pscope(deps: Pick<AppDeps, 'db'>, c: AppContext): ProjectsScope {
  return projectsScope(deps.db, c.get('workspaceId'));
}

export interface ProjectRequestCtx {
  scope: ProjectsScope;
  project: ProjectRow;
  isMember: boolean;
  isLead: boolean;
  /** Permission resource context, optionally extended with task flags. */
  resource: (extra?: Pick<ResourceContext, 'isAssignee' | 'isCreator'>) => ResourceContext;
}

/**
 * Load a project by path id and resolve the caller's relationship to it.
 * 404 when the project does not exist OR the caller may not view it.
 */
export async function loadProject(
  deps: Pick<AppDeps, 'db'>,
  c: AppContext,
  projectId: string,
): Promise<ProjectRequestCtx> {
  assertUuid(projectId, 'Project');
  const scope = pscope(deps, c);
  const project = await scope.projects.byId(projectId);
  if (!project) {
    throw new ApiError(404, 'not_found', 'Project not found');
  }
  const userId = c.get('user').id;
  const isMember = await scope.members.isMember(project.id, userId);
  const isLead = project.leadUserId === userId;
  const resource = (extra?: Pick<ResourceContext, 'isAssignee' | 'isCreator'>): ResourceContext => ({
    isProjectMember: isMember,
    isProjectLead: isLead,
    ...extra,
  });
  if (!can(c.get('role'), 'project.view', resource())) {
    throw new ApiError(404, 'not_found', 'Project not found');
  }
  return { scope, project, isMember, isLead, resource };
}

/** 403 unless the caller's role passes `can()` for this action/resource. */
export function requireCan(
  c: AppContext,
  action: PermissionAction,
  resource: ResourceContext,
): void {
  if (!can(c.get('role'), action, resource)) {
    throw new ApiError(403, 'forbidden', `Requires permission: ${action}`);
  }
}

/** Task-level resource context: assignee/creator flags on top of project ones. */
export function taskResource(
  ctx: ProjectRequestCtx,
  task: TaskViewEntry,
  userId: string,
): ResourceContext {
  return ctx.resource({
    isAssignee: (task.assigneeIds ?? []).includes(userId),
    isCreator: task.createdBy === userId,
  });
}

export const DONE_STATUSES = ['done', 'wontdo'] as const;

export function isDoneStatus(status: string): boolean {
  return status === 'done' || status === 'wontdo';
}

/** completed_at transition when a task's status changes. */
export function completedAtFor(oldStatus: string, newStatus: string, prev: Date | null): Date | null {
  if (isDoneStatus(newStatus)) return isDoneStatus(oldStatus) ? prev : new Date();
  return null;
}
