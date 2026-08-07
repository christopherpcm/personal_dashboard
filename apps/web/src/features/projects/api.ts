/**
 * Typed API layer for the /v1/projects family, built on the shared apiFetch
 * client (relative paths, auth + workspace headers injected).
 */
import { apiFetch } from '../../lib/api/client';
import type {
  ActivityEntry,
  ApiProject,
  ApiSprint,
  BoardData,
  MemberCandidate,
  ProjectDetail,
  ProjectLabel,
  ProjectOverviewCard,
  ProjectTask,
  ProjectTaskPriority,
  ProjectTaskStatus,
  TaskComment,
  TimelineData,
  WorkloadRow,
} from './types';

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export function listProjects(): Promise<ApiProject[]> {
  return apiFetch<{ projects: ApiProject[] }>('/v1/projects').then((r) => r.projects);
}

export function getProject(id: string): Promise<ProjectDetail> {
  return apiFetch(`/v1/projects/${id}`);
}

export function createProject(input: {
  name: string;
  key: string;
  color?: string;
  description?: string;
}): Promise<ApiProject> {
  return apiFetch<{ project: ApiProject }>('/v1/projects', {
    method: 'POST',
    body: input,
  }).then((r) => r.project);
}

export function updateProject(
  id: string,
  patch: Partial<Pick<ApiProject, 'name' | 'key' | 'description' | 'color' | 'status' | 'leadUserId'>>,
): Promise<ApiProject> {
  return apiFetch<{ project: ApiProject }>(`/v1/projects/${id}`, {
    method: 'PATCH',
    body: patch,
  }).then((r) => r.project);
}

export function deleteProject(id: string): Promise<void> {
  return apiFetch(`/v1/projects/${id}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export function listMemberCandidates(projectId: string): Promise<MemberCandidate[]> {
  return apiFetch<{ candidates: MemberCandidate[] }>(
    `/v1/projects/${projectId}/members/candidates`,
  ).then((r) => r.candidates);
}

export function addProjectMember(projectId: string, userId: string): Promise<void> {
  return apiFetch(`/v1/projects/${projectId}/members`, {
    method: 'POST',
    body: { userId },
  });
}

export function removeProjectMember(projectId: string, userId: string): Promise<void> {
  return apiFetch(`/v1/projects/${projectId}/members/${userId}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Project labels (shared, project-scoped "epics" — NOT personal tags)
// ---------------------------------------------------------------------------

export function listLabels(projectId: string): Promise<ProjectLabel[]> {
  return apiFetch<{ labels: ProjectLabel[] }>(`/v1/projects/${projectId}/labels`).then(
    (r) => r.labels,
  );
}

export function createLabel(
  projectId: string,
  input: { name: string; color?: string },
): Promise<ProjectLabel> {
  return apiFetch<{ label: ProjectLabel }>(`/v1/projects/${projectId}/labels`, {
    method: 'POST',
    body: input,
  }).then((r) => r.label);
}

export function updateLabel(
  projectId: string,
  labelId: string,
  patch: { name?: string; color?: string | null; sortOrder?: number },
): Promise<ProjectLabel> {
  return apiFetch<{ label: ProjectLabel }>(`/v1/projects/${projectId}/labels/${labelId}`, {
    method: 'PATCH',
    body: patch,
  }).then((r) => r.label);
}

export function deleteLabel(projectId: string, labelId: string): Promise<void> {
  return apiFetch(`/v1/projects/${projectId}/labels/${labelId}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Sprints
// ---------------------------------------------------------------------------

export function listSprints(projectId: string): Promise<ApiSprint[]> {
  return apiFetch<{ sprints: ApiSprint[] }>(`/v1/projects/${projectId}/sprints`).then(
    (r) => r.sprints,
  );
}

export function createSprint(
  projectId: string,
  input: { name: string; goal?: string; startDate?: string; endDate?: string },
): Promise<ApiSprint> {
  return apiFetch<{ sprint: ApiSprint }>(`/v1/projects/${projectId}/sprints`, {
    method: 'POST',
    body: input,
  }).then((r) => r.sprint);
}

export function deleteSprint(projectId: string, sprintId: string): Promise<void> {
  return apiFetch(`/v1/projects/${projectId}/sprints/${sprintId}`, { method: 'DELETE' });
}

export function startSprint(projectId: string, sprintId: string): Promise<ApiSprint> {
  return apiFetch<{ sprint: ApiSprint }>(`/v1/projects/${projectId}/sprints/${sprintId}/start`, {
    method: 'POST',
    body: {},
  }).then((r) => r.sprint);
}

export function completeSprint(
  projectId: string,
  sprintId: string,
  moveTo: 'backlog' | string,
): Promise<{ sprint: ApiSprint; movedTaskIds: string[] }> {
  return apiFetch(`/v1/projects/${projectId}/sprints/${sprintId}/complete`, {
    method: 'POST',
    body: { moveTo },
  });
}

// ---------------------------------------------------------------------------
// Board / backlog / tasks
// ---------------------------------------------------------------------------

export function getBoard(projectId: string, sprintId?: string): Promise<BoardData> {
  const qs = sprintId ? `?sprint=${sprintId}` : '';
  return apiFetch(`/v1/projects/${projectId}/board${qs}`);
}

export interface BoardMoveBody {
  taskId: string;
  toStatus: ProjectTaskStatus;
  toSortOrder: number;
  toSprintId?: string | null;
  assigneeId?: string | null;
}

export function moveBoardTask(projectId: string, body: BoardMoveBody): Promise<ProjectTask> {
  return apiFetch<{ task: ProjectTask }>(`/v1/projects/${projectId}/board/move`, {
    method: 'POST',
    body,
  }).then((r) => r.task);
}

export function getBacklog(projectId: string): Promise<ProjectTask[]> {
  return apiFetch<{ tasks: ProjectTask[] }>(`/v1/projects/${projectId}/backlog`).then(
    (r) => r.tasks,
  );
}

export function createProjectTask(
  projectId: string,
  input: {
    title: string;
    descriptionMd?: string;
    priority?: ProjectTaskPriority;
    sprintId?: string | null;
    /** Shared project label (epic-style); must belong to this project. */
    projectLabelId?: string | null;
    assigneeId?: string | null;
    estimatePoints?: number | null;
    /** ISO datetime; server schema (createProjectTaskInput) accepts dueAt. */
    dueAt?: string | null;
    /** When set, creates the task as a subtask of the given parent. */
    parentTaskId?: string | null;
  },
): Promise<ProjectTask> {
  return apiFetch<{ task: ProjectTask }>(`/v1/projects/${projectId}/tasks`, {
    method: 'POST',
    body: input,
  }).then((r) => r.task);
}

export function getProjectTask(projectId: string, taskId: string): Promise<ProjectTask> {
  return apiFetch<{ task: ProjectTask }>(`/v1/projects/${projectId}/tasks/${taskId}`).then(
    (r) => r.task,
  );
}

export function updateProjectTask(
  projectId: string,
  taskId: string,
  patch: {
    title?: string;
    descriptionMd?: string | null;
    priority?: ProjectTaskPriority;
    status?: ProjectTaskStatus;
    estimatePoints?: number | null;
    durationMinutes?: number | null;
    dueAt?: string | null;
    startAt?: string | null;
    sortOrder?: number;
    /** Re-parent the task; null detaches it to top-level. */
    parentTaskId?: string | null;
    /** Shared project label; null clears it. Must belong to this task's project. */
    projectLabelId?: string | null;
  },
): Promise<ProjectTask> {
  return apiFetch<{ task: ProjectTask }>(`/v1/projects/${projectId}/tasks/${taskId}`, {
    method: 'PATCH',
    body: patch,
  }).then((r) => r.task);
}

export function assignProjectTask(
  projectId: string,
  taskId: string,
  assigneeId: string | null,
): Promise<ProjectTask> {
  return apiFetch<{ task: ProjectTask }>(`/v1/projects/${projectId}/tasks/${taskId}/assign`, {
    method: 'POST',
    body: { assigneeId },
  }).then((r) => r.task);
}

/** Replace the task's full assignee set (primary included). */
export function setProjectTaskAssignees(
  projectId: string,
  taskId: string,
  assigneeIds: string[],
): Promise<ProjectTask> {
  return apiFetch<{ task: ProjectTask }>(`/v1/projects/${projectId}/tasks/${taskId}/assignees`, {
    method: 'POST',
    body: { assigneeIds },
  }).then((r) => r.task);
}

export function setProjectTaskSprint(
  projectId: string,
  taskId: string,
  sprintId: string | null,
): Promise<ProjectTask> {
  return apiFetch<{ task: ProjectTask }>(`/v1/projects/${projectId}/tasks/${taskId}/sprint`, {
    method: 'POST',
    body: { sprintId },
  }).then((r) => r.task);
}

export function getWorkload(
  projectId: string,
  sprintId?: string,
): Promise<{ sprint: ApiSprint | null; workload: WorkloadRow[] }> {
  const qs = sprintId ? `?sprint=${sprintId}` : '';
  return apiFetch(`/v1/projects/${projectId}/workload${qs}`);
}

export function getTimeline(projectId: string, sprintId?: string): Promise<TimelineData> {
  const qs = sprintId ? `?sprint=${sprintId}` : '';
  return apiFetch(`/v1/projects/${projectId}/timeline${qs}`);
}

// ---------------------------------------------------------------------------
// Projects overview (the /projects page cards)
// ---------------------------------------------------------------------------

export function getProjectsOverview(): Promise<ProjectOverviewCard[]> {
  return apiFetch<{ projects: ProjectOverviewCard[] }>('/v1/projects/overview').then(
    (r) => r.projects,
  );
}

// ---------------------------------------------------------------------------
// Comments & activity
// ---------------------------------------------------------------------------

export function listComments(taskId: string): Promise<TaskComment[]> {
  return apiFetch<{ comments: TaskComment[] }>(`/v1/tasks/${taskId}/comments`).then(
    (r) => r.comments,
  );
}

export function createComment(taskId: string, bodyMd: string): Promise<TaskComment> {
  return apiFetch<{ comment: TaskComment }>(`/v1/tasks/${taskId}/comments`, {
    method: 'POST',
    body: { bodyMd },
  }).then((r) => r.comment);
}

export function getProjectActivity(projectId: string, limit = 50): Promise<ActivityEntry[]> {
  return apiFetch<{ activity: ActivityEntry[] }>(
    `/v1/projects/${projectId}/activity?limit=${limit}`,
  ).then((r) => r.activity);
}

// ---------------------------------------------------------------------------
// Me (current user id, needed for lead/assignee checks)
// ---------------------------------------------------------------------------

export interface MeUser {
  id: string;
  email: string;
  displayName: string | null;
}

export function getMe(): Promise<MeUser> {
  return apiFetch<{ user: MeUser }>('/v1/me', { skipWorkspaceHeader: true }).then((r) => r.user);
}
