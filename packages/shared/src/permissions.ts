/**
 * Role/permission model (plan.md §5). `can()` is the single source of truth,
 * used by the backend to authorize and by the frontend to hide UI.
 * Backend is authoritative; frontend gating is UX only.
 */

export const ROLES = ['member', 'project_admin', 'global_admin'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Context about the resource being acted on. All flags default to `false`
 * when omitted — `can()` fails closed.
 */
export interface ResourceContext {
  /** Caller owns the personal entity (list/tag/habit/filter/...). */
  isOwner?: boolean;
  /** Caller is the lead of the project in question. */
  isProjectLead?: boolean;
  /** Caller is a member of the project in question. */
  isProjectMember?: boolean;
  /** Caller is the assignee of the task in question. */
  isAssignee?: boolean;
  /** Caller created the task in question. */
  isCreator?: boolean;
}

export const PERMISSION_ACTIONS = [
  // Workspace administration
  'workspace.view',
  'workspace.manageSettings',
  'workspace.create',
  'workspace.members.view',
  'workspace.members.invite',
  'workspace.members.changeRole',
  'workspace.members.remove',
  // Projects & sprints
  'project.create',
  'project.view',
  'project.edit',
  'project.delete',
  'project.members.manage',
  'sprint.manage',
  /** Create/rename/recolor/delete a project's shared labels (NOT personal tags). */
  'project.labels.manage',
  // Tasks in projects
  'task.assign',
  'task.updateAssigned',
  'task.comment',
  'task.createInProject',
  'task.editInProject',
  'task.dependencies.manage',
  // Personal data (lists, tags, habits, filters, focus, personal tasks).
  // NOTE: even global_admin does NOT see/manage other users' personal data.
  'personal.manage',
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

type Rule = boolean | ((resource: ResourceContext) => boolean);

const owner = (r: ResourceContext) => r.isOwner === true;
const lead = (r: ResourceContext) => r.isProjectLead === true;
const projectMember = (r: ResourceContext) => r.isProjectMember === true;
const assignee = (r: ResourceContext) => r.isAssignee === true;
const creator = (r: ResourceContext) => r.isCreator === true;

/**
 * The permission map: action -> role -> rule.
 *
 * - Member: CRUD own personal data; view projects they belong to; update tasks
 *   assigned to them; comment on projects they belong to; assign any task to
 *   any fellow member within projects they belong to.
 * - Project Admin: member powers + create projects; edit/delete/manage members/
 *   sprints for projects they LEAD. (Assignment is a project-membership power,
 *   not a lead-only one — see task.assign.)
 * - Global Admin: workspace administration + all projects, but NOT other
 *   users' personal data.
 */
const PERMISSIONS: Record<PermissionAction, Record<Role, Rule>> = {
  'workspace.view': { member: true, project_admin: true, global_admin: true },
  'workspace.manageSettings': { member: false, project_admin: false, global_admin: true },
  // Not a per-workspace check like the others (there's no workspace yet) —
  // callers check this across a user's EXISTING memberships: allowed if they
  // hold global_admin in at least one, or have zero memberships (bootstrap).
  'workspace.create': { member: false, project_admin: false, global_admin: true },
  'workspace.members.view': { member: false, project_admin: true, global_admin: true },
  'workspace.members.invite': { member: false, project_admin: true, global_admin: true },
  'workspace.members.changeRole': { member: false, project_admin: false, global_admin: true },
  'workspace.members.remove': { member: false, project_admin: false, global_admin: true },

  'project.create': { member: false, project_admin: true, global_admin: true },
  'project.view': { member: projectMember, project_admin: projectMember, global_admin: true },
  'project.edit': { member: false, project_admin: lead, global_admin: true },
  'project.delete': { member: false, project_admin: lead, global_admin: true },
  'project.members.manage': { member: false, project_admin: lead, global_admin: true },
  'sprint.manage': { member: false, project_admin: lead, global_admin: true },
  // Managing the label set is a lead/global-admin power. ASSIGNING an existing
  // label to a task is gated by task.editInProject instead.
  'project.labels.manage': { member: false, project_admin: lead, global_admin: true },

  'task.assign': { member: projectMember, project_admin: projectMember, global_admin: true },
  'task.updateAssigned': {
    member: assignee,
    project_admin: (r) => assignee(r) || lead(r),
    global_admin: true,
  },
  'task.comment': { member: projectMember, project_admin: projectMember, global_admin: true },
  // Any project member may add tasks to the project backlog/board.
  'task.createInProject': {
    member: projectMember,
    project_admin: projectMember,
    global_admin: true,
  },
  // Editing/moving a project task (board drag, field edits): the assignee,
  // the task's creator, the project lead, or a global admin.
  'task.editInProject': {
    member: (r) => assignee(r) || creator(r),
    project_admin: (r) => assignee(r) || creator(r) || lead(r),
    global_admin: true,
  },
  // Timeline dependency connectors are informational — any project member.
  'task.dependencies.manage': {
    member: projectMember,
    project_admin: projectMember,
    global_admin: true,
  },

  'personal.manage': { member: owner, project_admin: owner, global_admin: owner },
};

/**
 * Check whether `role` may perform `action` on a resource described by
 * `resource`. Unknown context flags default to false (fail closed).
 */
export function can(
  role: Role,
  action: PermissionAction,
  resource: ResourceContext = {},
): boolean {
  const rule = PERMISSIONS[action][role];
  return typeof rule === 'function' ? rule(resource) : rule;
}
