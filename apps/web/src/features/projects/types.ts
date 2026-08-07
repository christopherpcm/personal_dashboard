/**
 * Wire types for the /v1/projects API family (Phase 4).
 * Local to the web app: apps/web deliberately has no dependency on
 * @flowtick/shared in this wave (the tasks wave owns that alignment).
 */

export const BOARD_STATUSES = ['open', 'in_progress', 'review', 'done'] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];

export type ProjectTaskStatus = 'open' | 'in_progress' | 'review' | 'done' | 'wontdo';
export type ProjectTaskPriority = 'none' | 'low' | 'med' | 'high';
export type SprintStatus = 'planned' | 'active' | 'completed';

export const STATUS_LABELS: Record<ProjectTaskStatus, string> = {
  open: 'To Do',
  in_progress: 'In Progress',
  review: 'Review',
  done: 'Done',
  wontdo: "Won't Do",
};

export interface ApiProject {
  id: string;
  workspaceId: string;
  name: string;
  key: string;
  description: string | null;
  leadUserId: string | null;
  status: 'active' | 'archived';
  color: string | null;
}

export interface ProjectMember {
  userId: string;
  email: string;
  displayName: string | null;
  isLead: boolean;
}

export interface MemberCandidate {
  userId: string;
  email: string;
  displayName: string | null;
}

/**
 * Shared, project-scoped label (epic-style, one per task).
 * NOT the personal `tags` concept — those stay owner-scoped and out of project UI.
 */
export interface ProjectLabel {
  id: string;
  projectId: string;
  name: string;
  color: string | null;
  sortOrder: number;
}

/** GET /v1/projects/:id payload. */
export interface ProjectDetail {
  project: ApiProject;
  members: ProjectMember[];
  labels?: ProjectLabel[];
}

export interface ApiSprint {
  id: string;
  projectId: string;
  name: string;
  goal: string | null;
  startDate: string | null;
  endDate: string | null;
  status: SprintStatus;
}

export interface ProjectTask {
  id: string;
  workspaceId: string;
  projectId: string;
  sprintId: string | null;
  /** Shared project label (epic-style); null = unlabeled. */
  projectLabelId?: string | null;
  title: string;
  descriptionMd: string | null;
  status: ProjectTaskStatus;
  priority: ProjectTaskPriority;
  dueAt: string | null;
  startAt: string | null;
  /** Primary assignee — always a member of `assigneeIds`. */
  assigneeId: string | null;
  /** Full assignee set (primary included). */
  assigneeIds: string[];
  estimatePoints: number | null;
  /** Estimated duration in minutes (null = unsized). */
  durationMinutes: number | null;
  sortOrder: number;
  createdBy: string;
  createdAt: string;
  completedAt: string | null;
  /** Parent task id when this task is a subtask; null for top-level. */
  parentTaskId?: string | null;
  /** Number of subtasks (present on list + detail responses). */
  subtaskCount?: number;
  /** Number of completed subtasks (present on list + detail responses). */
  subtaskDoneCount?: number;
  /** Full subtask objects; only present on the single-task detail response. */
  subtasks?: ProjectTask[];
}

/** One card on the /projects overview page (GET /v1/projects/overview). */
export interface ProjectOverviewCard {
  id: string;
  name: string;
  key: string;
  color: string | null;
  leadUserId: string | null;
  status: 'active' | 'archived';
  members: ProjectMember[];
  activeSprint: {
    id: string;
    name: string;
    startDate: string | null;
    endDate: string | null;
  } | null;
  doneCount: number;
  totalCount: number;
}

export interface BoardData {
  sprint: ApiSprint | null;
  columns: Record<ProjectTaskStatus, ProjectTask[]>;
}

export interface WorkloadRow {
  assigneeId: string | null;
  byStatus: Record<ProjectTaskStatus, number>;
  total: number;
  points: number;
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorId: string;
  authorName: string | null;
  authorEmail: string | null;
  bodyMd: string;
  createdAt: string;
}

export interface ActivityEntry {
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

export interface TimelineData {
  tasks: ProjectTask[];
  dependencies: { predecessorTaskId: string; successorTaskId: string }[];
}

export function memberLabel(m: { displayName: string | null; email: string }): string {
  return m.displayName ?? m.email;
}

export function initialsOf(m: { displayName: string | null; email: string }): string {
  const label = memberLabel(m);
  const parts = label.split(/[\s._@-]+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const second = parts.length > 1 ? (parts[1]?.[0] ?? '') : (parts[0]?.[1] ?? '');
  return (first + second).toUpperCase();
}
