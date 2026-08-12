/**
 * Frontend permission gating for the projects UI (plan.md §5).
 *
 * Mirrors the relevant slice of packages/shared/permissions.ts. The backend is
 * the source of truth — this only hides/disables UI. apps/web intentionally has
 * no dependency on @flowtick/shared in this wave (see features/projects/types.ts),
 * so the small subset the projects UI needs is duplicated here.
 */

export type Role = 'member' | 'project_admin' | 'global_admin';

export interface ProjectPermCtx {
  role: Role | undefined;
  /** Caller is the lead of this project. */
  isLead: boolean;
  /** Caller is a member of this project. */
  isMember: boolean;
}

export interface TaskPermCtx extends ProjectPermCtx {
  isAssignee: boolean;
  isCreator: boolean;
}

const isAdmin = (r: Role | undefined) => r === 'global_admin';

/** Create a project (project_admin | global_admin). Workspace-level, no project ctx. */
export function canCreateProject(role: Role | undefined): boolean {
  return role === 'project_admin' || role === 'global_admin';
}

/** Edit / delete / manage members of a project: lead (if project_admin) | global_admin. */
export function canManageProject(ctx: ProjectPermCtx): boolean {
  if (isAdmin(ctx.role)) return true;
  return ctx.role === 'project_admin' && ctx.isLead;
}

/** Manage sprints (create/start/complete/edit): lead (if project_admin) | global_admin. */
export function canManageSprint(ctx: ProjectPermCtx): boolean {
  return canManageProject(ctx);
}

/**
 * Manage the project's shared labels (`project.labels.manage`):
 * lead (if project_admin) | global_admin. ASSIGNING an existing label to a task
 * is a task edit (canEditTask), not a manage right.
 */
export function canManageLabels(ctx: ProjectPermCtx): boolean {
  return canManageProject(ctx);
}

/** Assign tasks to members: any project member; global admin. */
export function canAssign(ctx: ProjectPermCtx): boolean {
  if (isAdmin(ctx.role)) return true;
  return ctx.isMember;
}

/** Add a task to the project (any project member; global admin). */
export function canCreateTask(ctx: ProjectPermCtx): boolean {
  if (isAdmin(ctx.role)) return true;
  return ctx.isMember;
}

/** Comment on a project task (any project member; global admin). */
export function canComment(ctx: ProjectPermCtx): boolean {
  if (isAdmin(ctx.role)) return true;
  return ctx.isMember;
}

/**
 * Edit / move a project task: the assignee, the creator, the project lead
 * (if project_admin), or a global admin.
 */
export function canEditTask(ctx: TaskPermCtx): boolean {
  if (isAdmin(ctx.role)) return true;
  if (ctx.isAssignee || ctx.isCreator) return true;
  return ctx.role === 'project_admin' && ctx.isLead;
}
