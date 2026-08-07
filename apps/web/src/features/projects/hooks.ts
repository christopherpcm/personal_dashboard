/**
 * TanStack Query hooks for the projects feature: query keys, queries,
 * mutations (optimistic board moves), and SSE-driven targeted invalidation.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { connectEvents } from '../../lib/sse/events';
import { useWorkspaceStore } from '../../store/workspaceStore';
import * as pApi from './api';
import type { ApiProject, BoardData, ProjectTask } from './types';

// ---------------------------------------------------------------------------
// Query keys
// ---------------------------------------------------------------------------

export const projectKeys = {
  me: ['projects-me'] as const,
  list: ['projects'] as const,
  overview: ['projects-overview'] as const,
  detail: (id: string) => ['project', id] as const,
  sprints: (id: string) => ['project', id, 'sprints'] as const,
  board: (id: string, sprintId?: string) => ['project', id, 'board', sprintId ?? 'active'] as const,
  boards: (id: string) => ['project', id, 'board'] as const,
  backlog: (id: string) => ['project', id, 'backlog'] as const,
  workload: (id: string, sprintId?: string) =>
    ['project', id, 'workload', sprintId ?? 'active'] as const,
  workloads: (id: string) => ['project', id, 'workload'] as const,
  activity: (id: string) => ['project', id, 'activity'] as const,
  task: (id: string, taskId: string) => ['project', id, 'task', taskId] as const,
  candidates: (id: string) => ['project', id, 'candidates'] as const,
  labels: (id: string) => ['project', id, 'labels'] as const,
  comments: (taskId: string) => ['taskComments', taskId] as const,
};

/** Everything under one project that task/sprint events can stale. */
function invalidateProjectData(qc: QueryClient, projectId: string): void {
  void qc.invalidateQueries({ queryKey: projectKeys.boards(projectId) });
  void qc.invalidateQueries({ queryKey: projectKeys.backlog(projectId) });
  void qc.invalidateQueries({ queryKey: projectKeys.workloads(projectId) });
  void qc.invalidateQueries({ queryKey: projectKeys.activity(projectId) });
  void qc.invalidateQueries({ queryKey: ['project', projectId, 'task'] });
  void qc.invalidateQueries({ queryKey: ['project', projectId, 'timeline'] });
  // The /projects overview shows active-sprint done/total counts.
  void qc.invalidateQueries({ queryKey: projectKeys.overview });
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function useMe() {
  return useQuery({ queryKey: projectKeys.me, queryFn: pApi.getMe, staleTime: 5 * 60_000 });
}

/** Role of the current user in the ACTIVE workspace (from /v1/me at login). */
export function useWorkspaceRole(): string | undefined {
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeId = useWorkspaceStore((s) => s.activeWorkspaceId);
  return workspaces.find((w) => w.id === activeId)?.role;
}

export function useProjectList() {
  // Gate on an active workspace so we never fire a header-less /v1/projects
  // that 400s before the workspace store hydrates.
  const workspaceReady = useWorkspaceStore((s) => s.activeWorkspaceId !== null);
  return useQuery({
    queryKey: projectKeys.list,
    queryFn: pApi.listProjects,
    enabled: workspaceReady,
  });
}

export function useProjectsOverview() {
  const workspaceReady = useWorkspaceStore((s) => s.activeWorkspaceId !== null);
  return useQuery({
    queryKey: projectKeys.overview,
    queryFn: pApi.getProjectsOverview,
    enabled: workspaceReady,
  });
}

export function useProject(id: string) {
  return useQuery({ queryKey: projectKeys.detail(id), queryFn: () => pApi.getProject(id) });
}

export function useSprints(projectId: string) {
  return useQuery({
    queryKey: projectKeys.sprints(projectId),
    queryFn: () => pApi.listSprints(projectId),
  });
}

export function useBoard(projectId: string, sprintId?: string) {
  return useQuery({
    queryKey: projectKeys.board(projectId, sprintId),
    queryFn: () => pApi.getBoard(projectId, sprintId),
  });
}

export function useBacklog(projectId: string) {
  return useQuery({
    queryKey: projectKeys.backlog(projectId),
    queryFn: () => pApi.getBacklog(projectId),
  });
}

export function useWorkload(projectId: string, sprintId?: string) {
  return useQuery({
    queryKey: projectKeys.workload(projectId, sprintId),
    queryFn: () => pApi.getWorkload(projectId, sprintId),
  });
}

export function useProjectTask(projectId: string, taskId: string | null) {
  return useQuery({
    queryKey: projectKeys.task(projectId, taskId ?? 'none'),
    queryFn: () => pApi.getProjectTask(projectId, taskId as string),
    enabled: taskId !== null,
  });
}

export function useComments(taskId: string | null) {
  return useQuery({
    queryKey: projectKeys.comments(taskId ?? 'none'),
    queryFn: () => pApi.listComments(taskId as string),
    enabled: taskId !== null,
  });
}

export function useProjectLabels(projectId: string) {
  return useQuery({
    queryKey: projectKeys.labels(projectId),
    queryFn: () => pApi.listLabels(projectId),
  });
}

export function useMemberCandidates(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: projectKeys.candidates(projectId),
    queryFn: () => pApi.listMemberCandidates(projectId),
    enabled,
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: pApi.createProject,
    onSuccess: (project: ApiProject) => {
      void qc.invalidateQueries({ queryKey: projectKeys.list });
      void qc.invalidateQueries({ queryKey: projectKeys.overview });
      qc.setQueryData(projectKeys.list, (old: ApiProject[] | undefined) =>
        old ? [...old, project] : [project],
      );
    },
  });
}

/** PATCH /v1/projects/:id — rename, recolor, archive, or hand over the lead. */
export function useUpdateProject(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Parameters<typeof pApi.updateProject>[1]) =>
      pApi.updateProject(projectId, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
      void qc.invalidateQueries({ queryKey: projectKeys.list });
      void qc.invalidateQueries({ queryKey: projectKeys.overview });
    },
  });
}

export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: pApi.deleteProject,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.list });
      void qc.invalidateQueries({ queryKey: projectKeys.overview });
    },
  });
}

/** Board drag: optimistic column/order update, rollback on error. */
export function useMoveBoardTask(projectId: string, sprintId?: string) {
  const qc = useQueryClient();
  const key = projectKeys.board(projectId, sprintId);
  return useMutation({
    mutationFn: (body: pApi.BoardMoveBody) => pApi.moveBoardTask(projectId, body),
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<BoardData>(key);
      if (previous) {
        qc.setQueryData<BoardData>(key, applyMove(previous, body));
      }
      return { previous };
    },
    onError: (_err, _body, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous);
    },
    onSettled: () => {
      invalidateProjectData(qc, projectId);
    },
  });
}

function applyMove(board: BoardData, body: pApi.BoardMoveBody): BoardData {
  const columns = Object.fromEntries(
    Object.entries(board.columns).map(([status, tasks]) => [
      status,
      tasks.filter((t) => t.id !== body.taskId),
    ]),
  ) as BoardData['columns'];
  const moving = Object.values(board.columns)
    .flat()
    .find((t) => t.id === body.taskId);
  if (moving) {
    const updated: ProjectTask = {
      ...moving,
      status: body.toStatus,
      sortOrder: body.toSortOrder,
      ...(body.toSprintId !== undefined ? { sprintId: body.toSprintId } : {}),
      ...(body.assigneeId !== undefined ? { assigneeId: body.assigneeId } : {}),
    };
    // dropped out of this sprint -> it leaves the board optimistically
    if (body.toSprintId === undefined || body.toSprintId === moving.sprintId) {
      const col = [...columns[body.toStatus], updated].sort((a, b) => a.sortOrder - b.sortOrder);
      columns[body.toStatus] = col;
    }
  }
  return { ...board, columns };
}

export function useCreateProjectTask(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof pApi.createProjectTask>[1]) =>
      pApi.createProjectTask(projectId, input),
    onSuccess: () => invalidateProjectData(qc, projectId),
  });
}

export function useUpdateProjectTask(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskId,
      patch,
    }: {
      taskId: string;
      patch: Parameters<typeof pApi.updateProjectTask>[2];
    }) => pApi.updateProjectTask(projectId, taskId, patch),
    onSuccess: (task) => {
      qc.setQueryData(projectKeys.task(projectId, task.id), task);
      invalidateProjectData(qc, projectId);
    },
  });
}

export function useAssignProjectTask(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, assigneeId }: { taskId: string; assigneeId: string | null }) =>
      pApi.assignProjectTask(projectId, taskId, assigneeId),
    onSuccess: (task) => {
      qc.setQueryData(projectKeys.task(projectId, task.id), task);
      invalidateProjectData(qc, projectId);
    },
  });
}

export function useSetProjectTaskAssignees(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, assigneeIds }: { taskId: string; assigneeIds: string[] }) =>
      pApi.setProjectTaskAssignees(projectId, taskId, assigneeIds),
    onSuccess: (task) => {
      qc.setQueryData(projectKeys.task(projectId, task.id), task);
      invalidateProjectData(qc, projectId);
    },
  });
}

export function useSetTaskSprint(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, sprintId }: { taskId: string; sprintId: string | null }) =>
      pApi.setProjectTaskSprint(projectId, taskId, sprintId),
    onSuccess: () => invalidateProjectData(qc, projectId),
  });
}

export function useCreateSprint(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof pApi.createSprint>[1]) =>
      pApi.createSprint(projectId, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.sprints(projectId) });
    },
  });
}

export function useStartSprint(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sprintId: string) => pApi.startSprint(projectId, sprintId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.sprints(projectId) });
      invalidateProjectData(qc, projectId);
    },
  });
}

export function useCompleteSprint(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sprintId, moveTo }: { sprintId: string; moveTo: 'backlog' | string }) =>
      pApi.completeSprint(projectId, sprintId, moveTo),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.sprints(projectId) });
      invalidateProjectData(qc, projectId);
    },
  });
}

export function useDeleteSprint(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sprintId: string) => pApi.deleteSprint(projectId, sprintId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.sprints(projectId) });
      invalidateProjectData(qc, projectId);
    },
  });
}

export function useCreateComment(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (bodyMd: string) => pApi.createComment(taskId, bodyMd),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.comments(taskId) });
    },
  });
}

/** Create/rename/recolor/delete project labels. Mirrors the sprint mutation hooks. */
export function useProjectLabelMutations(projectId: string) {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: projectKeys.labels(projectId) });
    void qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
    invalidateProjectData(qc, projectId);
  };
  const create = useMutation({
    mutationFn: (input: { name: string; color?: string }) => pApi.createLabel(projectId, input),
    onSuccess: invalidate,
  });
  const update = useMutation({
    mutationFn: ({
      labelId,
      patch,
    }: {
      labelId: string;
      patch: Parameters<typeof pApi.updateLabel>[2];
    }) => pApi.updateLabel(projectId, labelId, patch),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (labelId: string) => pApi.deleteLabel(projectId, labelId),
    onSuccess: invalidate,
  });
  return { create, update, remove };
}

export function useProjectMembersMutations(projectId: string) {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
    void qc.invalidateQueries({ queryKey: projectKeys.candidates(projectId) });
    void qc.invalidateQueries({ queryKey: projectKeys.overview });
    invalidateProjectData(qc, projectId);
  };
  const add = useMutation({
    mutationFn: (userId: string) => pApi.addProjectMember(projectId, userId),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => pApi.removeProjectMember(projectId, userId),
    onSuccess: invalidate,
  });
  return { add, remove };
}

// ---------------------------------------------------------------------------
// SSE -> targeted invalidation (plan.md §11)
// ---------------------------------------------------------------------------

const TASKISH_EVENTS = ['task.created', 'task.updated', 'task.deleted'] as const;
const SPRINT_EVENTS = ['sprint.created', 'sprint.updated', 'sprint.deleted'] as const;
const PROJECT_EVENTS = ['project.created', 'project.updated', 'project.deleted'] as const;

/**
 * Subscribe the project page to workspace events and invalidate only the
 * queries each event can affect. One stream per mounted project page.
 */
export function useProjectEvents(projectId: string): void {
  const qc = useQueryClient();
  useEffect(() => {
    const conn = connectEvents({ queryClient: qc });
    const subs: Array<() => void> = [];
    for (const type of TASKISH_EVENTS) {
      subs.push(conn.subscribe(type, () => invalidateProjectData(qc, projectId)));
    }
    for (const type of SPRINT_EVENTS) {
      subs.push(
        conn.subscribe(type, () => {
          void qc.invalidateQueries({ queryKey: projectKeys.sprints(projectId) });
          invalidateProjectData(qc, projectId);
        }),
      );
    }
    for (const type of PROJECT_EVENTS) {
      subs.push(
        conn.subscribe(type, () => {
          void qc.invalidateQueries({ queryKey: projectKeys.list });
          void qc.invalidateQueries({ queryKey: projectKeys.overview });
          void qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
          // label CRUD publishes project.updated
          void qc.invalidateQueries({ queryKey: projectKeys.labels(projectId) });
        }),
      );
    }
    subs.push(
      conn.subscribe('comment.created', () => {
        void qc.invalidateQueries({ queryKey: ['taskComments'] });
        void qc.invalidateQueries({ queryKey: projectKeys.activity(projectId) });
      }),
    );
    return () => {
      subs.forEach((off) => off());
      conn.close();
    };
  }, [qc, projectId]);
}

