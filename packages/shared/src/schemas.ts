import { z } from 'zod';
import { isValidTimeZone } from './tasks/timeWindows';
import { ROLES } from './permissions';

// ---------------------------------------------------------------------------
// Enums (mirror the Postgres enums in packages/db — fixed sets for v1)
// ---------------------------------------------------------------------------

export const roleSchema = z.enum(ROLES);

export const TASK_STATUSES = ['open', 'in_progress', 'review', 'done', 'wontdo'] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['none', 'low', 'med', 'high'] as const;
export const taskPrioritySchema = z.enum(TASK_PRIORITIES);
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const SPRINT_STATUSES = ['planned', 'active', 'completed'] as const;
export const sprintStatusSchema = z.enum(SPRINT_STATUSES);
export type SprintStatus = (typeof SPRINT_STATUSES)[number];

export const repeatFromSchema = z.enum(['due', 'completion']);
export const reminderChannelSchema = z.enum(['inapp', 'push']);
export const occurrenceStatusSchema = z.enum(['completed', 'skipped']);
export const focusTypeSchema = z.enum(['pomo', 'stopwatch']);
export const projectStatusSchema = z.enum(['active', 'archived']);

// ---------------------------------------------------------------------------
// Core entity schemas (API wire shapes, camelCase)
// ---------------------------------------------------------------------------

export const userSchema = z.object({
  id: z.string().min(1), // Cognito sub (or "dev-…" in dev mode)
  email: z.email(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  timezone: z.string().nullable(),
});
export type User = z.infer<typeof userSchema>;

export const workspaceSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  createdBy: z.string().nullable(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const membershipSchema = z.object({
  workspaceId: z.uuid(),
  userId: z.string().min(1),
  role: roleSchema,
});
export type Membership = z.infer<typeof membershipSchema>;

export const inviteSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  email: z.email(),
  role: roleSchema,
  invitedBy: z.string().nullable(),
  acceptedAt: z.string().nullable(),
});
export type Invite = z.infer<typeof inviteSchema>;

export const listSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  ownerUserId: z.string().min(1),
  folderId: z.uuid().nullable(),
  name: z.string().min(1),
  color: z.string().nullable(),
  emoji: z.string().nullable(),
  viewMode: z.string().nullable(),
  sortOrder: z.number(),
  isInbox: z.boolean(),
});
export type List = z.infer<typeof listSchema>;

export const taskSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  listId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  sprintId: z.uuid().nullable(),
  title: z.string().min(1),
  descriptionMd: z.string().nullable(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  dueAt: z.string().nullable(),
  startAt: z.string().nullable(),
  isAllDay: z.boolean(),
  tz: z.string().nullable(),
  isFloating: z.boolean(),
  recurrenceRrule: z.string().nullable(),
  repeatFrom: repeatFromSchema,
  assigneeId: z.string().nullable(),
  estimatePoints: z.number().nullable(),
  estimatedPomo: z.number().int().nullable(),
  sortOrder: z.number(),
  createdBy: z.string(),
  completedAt: z.string().nullable(),
});
export type Task = z.infer<typeof taskSchema>;

export const projectSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  name: z.string().min(1),
  key: z.string().min(1),
  description: z.string().nullable(),
  leadUserId: z.string().nullable(),
  status: projectStatusSchema,
  color: z.string().nullable(),
});
export type Project = z.infer<typeof projectSchema>;

export const sprintSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  projectId: z.uuid(),
  name: z.string().min(1),
  goal: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  status: sprintStatusSchema,
});
export type Sprint = z.infer<typeof sprintSchema>;

// ---------------------------------------------------------------------------
// API input schemas (Phase 1 surface)
// ---------------------------------------------------------------------------

export const createWorkspaceInput = z.object({
  name: z.string().trim().min(1).max(120),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceInput>;

export const createInviteInput = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  role: roleSchema.default('member'),
});
export type CreateInviteInput = z.infer<typeof createInviteInput>;

export const updateMemberRoleInput = z.object({
  role: roleSchema,
});
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleInput>;

export const createListInput = z.object({
  name: z.string().trim().min(1).max(120),
  color: z.string().max(32).optional(),
  emoji: z.string().max(16).optional(),
  folderId: z.uuid().optional(),
});
export type CreateListInput = z.infer<typeof createListInput>;

export const devLoginInput = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  displayName: z.string().trim().min(1).max(120).optional(),
});
export type DevLoginInput = z.infer<typeof devLoginInput>;

/**
 * PATCH /v1/me — user-level identity settings. Deliberately BOOTSTRAP-EXEMPT
 * (no X-Workspace-Id): a brand-new user has no workspace yet, and their
 * timezone is a property of them, not of a workspace.
 */
export const updateMeInput = z
  .object({
    /**
     * IANA zone, e.g. "Asia/Kolkata", "America/Santiago", "Asia/Tokyo". Stored
     * on users.timezone (a column, not prefs jsonb) because background jobs —
     * the daily digest above all — need "which day is it for this person"
     * without unpacking JSON.
     */
    timezone: z
      .string()
      .min(1)
      .max(64)
      .refine((tz) => isValidTimeZone(tz), { message: 'Unknown IANA timezone' })
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateMeInput = z.infer<typeof updateMeInput>;
