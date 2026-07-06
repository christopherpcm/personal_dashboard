import { describe, expect, it } from 'vitest';
import { can, type Role } from './permissions';
import {
  boardMoveInput,
  completeSprintInput,
  createProjectInput,
  createSprintInput,
  parseMentions,
  projectKeySchema,
  type MentionCandidate,
} from './projects';

// ---------------------------------------------------------------------------
// New permission entries (role × context matrix)
// ---------------------------------------------------------------------------

describe('project permission additions', () => {
  const roles: Role[] = ['member', 'project_admin', 'global_admin'];

  it('task.createInProject: any project member; global_admin always', () => {
    for (const role of roles) {
      expect(can(role, 'task.createInProject', { isProjectMember: true })).toBe(true);
    }
    expect(can('member', 'task.createInProject', {})).toBe(false);
    expect(can('project_admin', 'task.createInProject', {})).toBe(false);
    expect(can('global_admin', 'task.createInProject', {})).toBe(true);
  });

  it('task.editInProject: assignee or creator; lead for project_admin; global_admin always', () => {
    expect(can('member', 'task.editInProject', { isAssignee: true })).toBe(true);
    expect(can('member', 'task.editInProject', { isCreator: true })).toBe(true);
    expect(can('member', 'task.editInProject', { isProjectMember: true })).toBe(false);
    expect(can('project_admin', 'task.editInProject', { isProjectLead: true })).toBe(true);
    expect(can('project_admin', 'task.editInProject', { isProjectMember: true })).toBe(false);
    expect(can('global_admin', 'task.editInProject', {})).toBe(true);
  });

  it('task.dependencies.manage: any project member', () => {
    expect(can('member', 'task.dependencies.manage', { isProjectMember: true })).toBe(true);
    expect(can('member', 'task.dependencies.manage', {})).toBe(false);
    expect(can('global_admin', 'task.dependencies.manage', {})).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

describe('project schemas', () => {
  it('normalizes and validates project keys', () => {
    expect(projectKeySchema.parse(' web ')).toBe('WEB');
    expect(projectKeySchema.parse('a1')).toBe('A1');
    expect(() => projectKeySchema.parse('W')).toThrow(); // too short
    expect(() => projectKeySchema.parse('1WEB')).toThrow(); // starts with digit
    expect(() => projectKeySchema.parse('TOOLONGKEY123')).toThrow();
    expect(() => projectKeySchema.parse('WE B')).toThrow();
  });

  it('createProjectInput requires name + key', () => {
    const ok = createProjectInput.parse({ name: 'Website', key: 'web' });
    expect(ok.key).toBe('WEB');
    expect(createProjectInput.safeParse({ name: '', key: 'WEB' }).success).toBe(false);
  });

  it('createSprintInput rejects endDate before startDate', () => {
    expect(
      createSprintInput.safeParse({
        name: 'S1',
        startDate: '2026-07-10',
        endDate: '2026-07-01',
      }).success,
    ).toBe(false);
    expect(
      createSprintInput.safeParse({
        name: 'S1',
        startDate: '2026-07-01',
        endDate: '2026-07-14',
      }).success,
    ).toBe(true);
  });

  it('completeSprintInput defaults to backlog and accepts a sprint uuid', () => {
    expect(completeSprintInput.parse({}).moveTo).toBe('backlog');
    const id = '7d3c9f4e-5b1a-4c2d-9e8f-1a2b3c4d5e6f';
    expect(completeSprintInput.parse({ moveTo: id }).moveTo).toBe(id);
    expect(completeSprintInput.safeParse({ moveTo: 'nonsense' }).success).toBe(false);
  });

  it('boardMoveInput distinguishes absent vs null toSprintId', () => {
    const base = {
      taskId: '7d3c9f4e-5b1a-4c2d-9e8f-1a2b3c4d5e6f',
      toStatus: 'in_progress',
      toSortOrder: 2.5,
    };
    expect(boardMoveInput.parse(base).toSprintId).toBeUndefined();
    expect(boardMoveInput.parse({ ...base, toSprintId: null }).toSprintId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// @mention parsing
// ---------------------------------------------------------------------------

describe('parseMentions', () => {
  const members: MentionCandidate[] = [
    { userId: 'u-alice', email: 'alice@flowtick.dev', displayName: 'Alice Doe' },
    { userId: 'u-bob', email: 'bob@flowtick.dev', displayName: 'Bob' },
    { userId: 'u-bobby', email: 'bobby@flowtick.dev', displayName: 'Bobby Tables' },
    { userId: 'u-noname', email: 'noname@flowtick.dev', displayName: null },
  ];

  it('matches @email case-insensitively', () => {
    expect(parseMentions('ping @ALICE@flowtick.dev please', members)).toEqual(['u-alice']);
  });

  it('matches @displayName including spaces', () => {
    expect(parseMentions('cc @Alice Doe on this', members)).toEqual(['u-alice']);
  });

  it('does not match @bob inside @bobby@flowtick.dev', () => {
    expect(parseMentions('hey @bobby@flowtick.dev take a look', members)).toEqual(['u-bobby']);
    expect(parseMentions('hey @bobbyx take a look', members)).toEqual([]);
  });

  it('matches a name at end of string and dedupes email+name hits', () => {
    expect(parseMentions('over to @Bob', members)).toEqual(['u-bob']);
    expect(parseMentions('@bob@flowtick.dev aka @Bob', members)).toEqual(['u-bob']);
  });

  it('handles null display names and no mentions', () => {
    expect(parseMentions('mention @noname@flowtick.dev', members)).toEqual(['u-noname']);
    expect(parseMentions('no mentions here', members)).toEqual([]);
    expect(parseMentions('bob without the at-sign', members)).toEqual([]);
  });

  it('multiple mentions in one comment', () => {
    const got = parseMentions('@Alice Doe and @bobby@flowtick.dev', members).sort();
    expect(got).toEqual(['u-alice', 'u-bobby']);
  });
});
