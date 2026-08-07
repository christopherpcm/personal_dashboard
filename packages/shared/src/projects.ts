/**
 * Phase 4 (Projects + Sprints + team collaboration) shared surface:
 * Zod input schemas for the /v1/projects routes, comment @mention parsing,
 * and the wire types the frontend consumes.
 *
 * Kept in ONE file (exported from index.ts with a single line) so sibling
 * waves editing schemas.ts never conflict with this one.
 */
import { z } from 'zod';
import {
  projectStatusSchema,
  taskPrioritySchema,
  taskStatusSchema,
  type TaskStatus,
} from './schemas';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** Project key, e.g. "WEB": 2–10 chars, A–Z then A–Z/0–9. Normalized upper-case. */
export const PROJECT_KEY_RE = /^[A-Z][A-Z0-9]{1,9}$/;

export const projectKeySchema = z
  .string()
  .trim()
  .transform((k) => k.toUpperCase())
  .pipe(
    z
      .string()
      .regex(PROJECT_KEY_RE, 'Key must be 2-10 characters: a letter then letters/digits'),
  );

/** Calendar date `YYYY-MM-DD` (sprints store dates, not instants). Private: habits.ts exports the canonical one. */
const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

/** Any datetime `Date.parse` accepts (stored as timestamptz). */
export const isoDateTimeSchema = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid datetime');

const sprintDatesOrdered = (s: {
  startDate?: string | null | undefined;
  endDate?: string | null | undefined;
}) => !s.startDate || !s.endDate || s.startDate <= s.endDate;

// ---------------------------------------------------------------------------
// Project inputs
// ---------------------------------------------------------------------------

export const createProjectInput = z.object({
  name: z.string().trim().min(1).max(120),
  key: projectKeySchema,
  description: z.string().max(4000).optional(),
  color: z.string().max(32).optional(),
  /** Defaults to the creator. Must be a workspace member. */
  leadUserId: z.string().min(1).optional(),
});
export type CreateProjectInput = z.infer<typeof createProjectInput>;

export const updateProjectInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  key: projectKeySchema.optional(),
  description: z.string().max(4000).nullable().optional(),
  color: z.string().max(32).nullable().optional(),
  status: projectStatusSchema.optional(),
  leadUserId: z.string().min(1).optional(),
});
export type UpdateProjectInput = z.infer<typeof updateProjectInput>;

export const addProjectMemberInput = z.object({
  userId: z.string().min(1),
});
export type AddProjectMemberInput = z.infer<typeof addProjectMemberInput>;

// ---------------------------------------------------------------------------
// Sprint inputs
// ---------------------------------------------------------------------------

export const createSprintInput = z
  .object({
    name: z.string().trim().min(1).max(120),
    goal: z.string().max(2000).optional(),
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.optional(),
  })
  .refine(sprintDatesOrdered, { message: 'endDate must be on or after startDate' });
export type CreateSprintInput = z.infer<typeof createSprintInput>;

export const updateSprintInput = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    goal: z.string().max(2000).nullable().optional(),
    startDate: isoDateSchema.nullable().optional(),
    endDate: isoDateSchema.nullable().optional(),
  })
  .refine(sprintDatesOrdered, { message: 'endDate must be on or after startDate' });
export type UpdateSprintInput = z.infer<typeof updateSprintInput>;

/** Where unfinished tasks go when a sprint completes. */
export const completeSprintInput = z.object({
  moveTo: z.union([z.literal('backlog'), z.uuid()]).default('backlog'),
});
export type CompleteSprintInput = z.infer<typeof completeSprintInput>;

// ---------------------------------------------------------------------------
// Project label inputs (shared, project-scoped "epics" — NOT personal tags)
// ---------------------------------------------------------------------------

export const createProjectLabelInput = z.object({
  name: z.string().trim().min(1).max(60),
  color: z.string().max(32).optional(),
});
export type CreateProjectLabelInput = z.infer<typeof createProjectLabelInput>;

export const updateProjectLabelInput = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    color: z.string().max(32).nullable().optional(),
    sortOrder: z.number().finite().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });
export type UpdateProjectLabelInput = z.infer<typeof updateProjectLabelInput>;

// ---------------------------------------------------------------------------
// Board / project-task inputs
// ---------------------------------------------------------------------------

export const boardMoveInput = z.object({
  taskId: z.uuid(),
  toStatus: taskStatusSchema,
  toSortOrder: z.number().finite(),
  /** Present = also move between sprint/backlog (null = backlog). */
  toSprintId: z.uuid().nullable().optional(),
  /** Present = also (re)assign (null = unassign). */
  assigneeId: z.string().min(1).nullable().optional(),
});
export type BoardMoveInput = z.infer<typeof boardMoveInput>;

export const createProjectTaskInput = z.object({
  title: z.string().trim().min(1).max(500),
  descriptionMd: z.string().max(20000).optional(),
  priority: taskPrioritySchema.optional(),
  status: taskStatusSchema.optional(),
  /** Promote this task to a subtask of another task in the same project (single-level). */
  parentTaskId: z.uuid().optional(),
  sprintId: z.uuid().nullable().optional(),
  /** Shared project label (epic-style). Must belong to this project. */
  projectLabelId: z.uuid().nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  /** Additional assignees beyond the primary (primary is always included). */
  assigneeIds: z.array(z.string().min(1)).optional(),
  estimatePoints: z.number().min(0).max(1000).nullable().optional(),
  dueAt: isoDateTimeSchema.nullable().optional(),
  startAt: isoDateTimeSchema.nullable().optional(),
});
export type CreateProjectTaskInput = z.infer<typeof createProjectTaskInput>;

export const updateProjectTaskInput = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  descriptionMd: z.string().max(20000).nullable().optional(),
  priority: taskPrioritySchema.optional(),
  status: taskStatusSchema.optional(),
  /** Re-parent (null detaches to top-level). Parent must share this task's project. */
  parentTaskId: z.uuid().nullable().optional(),
  /** Shared project label (null clears). Must belong to this task's project. */
  projectLabelId: z.uuid().nullable().optional(),
  estimatePoints: z.number().min(0).max(1000).nullable().optional(),
  /** Estimated duration in minutes (null = unsized). Additive parity with personal tasks. */
  durationMinutes: z.number().int().min(0).max(100000).nullable().optional(),
  dueAt: isoDateTimeSchema.nullable().optional(),
  startAt: isoDateTimeSchema.nullable().optional(),
  sortOrder: z.number().finite().optional(),
});
export type UpdateProjectTaskInput = z.infer<typeof updateProjectTaskInput>;

/** Set the PRIMARY assignee (also adds them to the full assignee set). */
export const assignTaskInput = z.object({
  assigneeId: z.string().min(1).nullable(),
});
export type AssignTaskInput = z.infer<typeof assignTaskInput>;

/** Replace the FULL assignee set. Drops the primary if it's no longer in the set. */
export const setTaskAssigneesInput = z.object({
  assigneeIds: z.array(z.string().min(1)),
});
export type SetTaskAssigneesInput = z.infer<typeof setTaskAssigneesInput>;

export const setTaskSprintInput = z.object({
  sprintId: z.uuid().nullable(),
});
export type SetTaskSprintInput = z.infer<typeof setTaskSprintInput>;

// ---------------------------------------------------------------------------
// Comments & dependencies
// ---------------------------------------------------------------------------

export const createCommentInput = z.object({
  bodyMd: z.string().trim().min(1).max(10000),
});
export type CreateCommentInput = z.infer<typeof createCommentInput>;

export const createDependencyInput = z.object({
  predecessorTaskId: z.uuid(),
  successorTaskId: z.uuid(),
});
export type CreateDependencyInput = z.infer<typeof createDependencyInput>;

// ---------------------------------------------------------------------------
// Notification types written by this wave
// ---------------------------------------------------------------------------

export const PROJECT_NOTIFICATION_TYPES = ['task.assigned', 'mention'] as const;
export type ProjectNotificationType = (typeof PROJECT_NOTIFICATION_TYPES)[number];

// ---------------------------------------------------------------------------
// @mention parsing (plan.md §7.5)
// ---------------------------------------------------------------------------

export interface MentionCandidate {
  userId: string;
  email: string;
  displayName: string | null;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Find workspace members mentioned in a comment body as `@email` or
 * `@displayName` (case-insensitive; display names may contain spaces).
 * A mention must not be immediately followed by a word character, so
 * "@bob" does not match inside "@bobby". Returns unique user ids.
 */
export function parseMentions(bodyMd: string, candidates: MentionCandidate[]): string[] {
  const hits = new Set<string>();
  for (const cand of candidates) {
    const needles = [cand.email, cand.displayName ?? ''].filter((n) => n.length > 0);
    for (const needle of needles) {
      const re = new RegExp(`@${escapeRegExp(needle)}(?![\\w.-])`, 'i');
      if (re.test(bodyMd)) {
        hits.add(cand.userId);
        break;
      }
    }
  }
  return [...hits];
}

// ---------------------------------------------------------------------------
// Wire types (API response shapes the frontend consumes)
// ---------------------------------------------------------------------------

export interface ProjectMemberWire {
  userId: string;
  email: string;
  displayName: string | null;
  isLead: boolean;
}

export interface ProjectLabelWire {
  id: string;
  projectId: string;
  name: string;
  color: string | null;
  sortOrder: number;
}

export interface WorkloadRowWire {
  /** null = unassigned bucket */
  assigneeId: string | null;
  byStatus: Record<TaskStatus, number>;
  total: number;
  points: number;
}

export interface ActivityEntryWire {
  id: string;
  entityType: string;
  entityId: string;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  action: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface CommentWire {
  id: string;
  taskId: string;
  authorId: string;
  authorName: string | null;
  authorEmail: string | null;
  bodyMd: string;
  createdAt: string;
}

export interface DependencyWire {
  predecessorTaskId: string;
  successorTaskId: string;
}
