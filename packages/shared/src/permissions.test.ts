import { describe, expect, it } from 'vitest';
import {
  can,
  PERMISSION_ACTIONS,
  ROLES,
  type PermissionAction,
  type ResourceContext,
  type Role,
} from './permissions';

/**
 * Full {role x action} matrix (plan.md §5, §12 "Permission tests").
 * Values: true | false | a resource context under which it must be true
 * (and must be false with an empty context).
 */
const MATRIX: Record<PermissionAction, Record<Role, boolean | ResourceContext>> = {
  'workspace.view': { member: true, project_admin: true, global_admin: true },
  'workspace.manageSettings': { member: false, project_admin: false, global_admin: true },
  'workspace.create': { member: false, project_admin: false, global_admin: true },
  'workspace.members.view': { member: false, project_admin: true, global_admin: true },
  'workspace.members.invite': { member: false, project_admin: true, global_admin: true },
  'workspace.members.changeRole': { member: false, project_admin: false, global_admin: true },
  'workspace.members.remove': { member: false, project_admin: false, global_admin: true },

  'project.create': { member: false, project_admin: true, global_admin: true },
  'project.view': {
    member: { isProjectMember: true },
    project_admin: { isProjectMember: true },
    global_admin: true,
  },
  'project.edit': { member: false, project_admin: { isProjectLead: true }, global_admin: true },
  'project.delete': { member: false, project_admin: { isProjectLead: true }, global_admin: true },
  'project.members.manage': {
    member: false,
    project_admin: { isProjectLead: true },
    global_admin: true,
  },
  'sprint.manage': { member: false, project_admin: { isProjectLead: true }, global_admin: true },
  'project.labels.manage': {
    member: false,
    project_admin: { isProjectLead: true },
    global_admin: true,
  },

  'task.assign': {
    member: { isProjectMember: true },
    project_admin: { isProjectMember: true },
    global_admin: true,
  },
  'task.updateAssigned': {
    member: { isAssignee: true },
    project_admin: { isAssignee: true },
    global_admin: true,
  },
  'task.comment': {
    member: { isProjectMember: true },
    project_admin: { isProjectMember: true },
    global_admin: true,
  },
  'task.createInProject': {
    member: { isProjectMember: true },
    project_admin: { isProjectMember: true },
    global_admin: true,
  },
  'task.editInProject': {
    member: { isAssignee: true },
    project_admin: { isProjectLead: true },
    global_admin: true,
  },
  'task.dependencies.manage': {
    member: { isProjectMember: true },
    project_admin: { isProjectMember: true },
    global_admin: true,
  },

  'personal.manage': {
    member: { isOwner: true },
    project_admin: { isOwner: true },
    global_admin: { isOwner: true },
  },
};

describe('can() permission matrix', () => {
  for (const action of PERMISSION_ACTIONS) {
    for (const role of ROLES) {
      const expected = MATRIX[action][role];
      if (typeof expected === 'boolean') {
        it(`${role} ${expected ? 'CAN' : 'CANNOT'} ${action}`, () => {
          expect(can(role, action)).toBe(expected);
          // A fully-false context must never grant more than the empty one.
          expect(
            can(role, action, {
              isOwner: false,
              isProjectLead: false,
              isProjectMember: false,
              isAssignee: false,
            }),
          ).toBe(expected);
        });
      } else {
        it(`${role} CAN ${action} only with ${JSON.stringify(expected)}`, () => {
          expect(can(role, action, expected)).toBe(true);
          expect(can(role, action)).toBe(false);
          expect(can(role, action, {})).toBe(false);
        });
      }
    }
  }

  it('global_admin does NOT see other users personal data (isOwner=false)', () => {
    expect(can('global_admin', 'personal.manage', { isOwner: false })).toBe(false);
    expect(can('global_admin', 'personal.manage', { isOwner: true })).toBe(true);
  });

  it('project_admin lead flag does not leak into other projects', () => {
    expect(can('project_admin', 'project.edit', { isProjectLead: false })).toBe(false);
    expect(can('project_admin', 'sprint.manage', { isProjectMember: true })).toBe(false);
  });

  it('project_admin lead can also update tasks in projects they lead', () => {
    expect(can('project_admin', 'task.updateAssigned', { isProjectLead: true })).toBe(true);
  });

  it('fails closed for empty resource context on contextual actions', () => {
    expect(can('member', 'personal.manage')).toBe(false);
    expect(can('member', 'project.view')).toBe(false);
    expect(can('member', 'task.updateAssigned')).toBe(false);
  });
});
