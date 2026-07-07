/**
 * Data layer for the project Sprint Calendar + Task Timeline tabs (plan.md
 * §7.4): the existing GET /v1/projects/:id/timeline?sprint= endpoint plus the
 * dependency add/remove endpoints. Query keys live under ['project', id] so
 * the project page's SSE invalidation paths can be extended cheaply.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '../../../lib/api/client';
import { getTimeline, updateProjectTask } from '../../projects/api';
import type { TimelineData } from '../../projects/types';

export const timelineKey = (projectId: string, sprintId?: string) =>
  ['project', projectId, 'timeline', sprintId ?? 'all'] as const;

export function useProjectTimeline(projectId: string, sprintId?: string, enabled = true) {
  return useQuery<TimelineData>({
    queryKey: timelineKey(projectId, sprintId),
    queryFn: () => getTimeline(projectId, sprintId),
    enabled,
  });
}

/** Patch a project task's dates; refetches everything under the project. */
export function useUpdateProjectTaskDates(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskId,
      patch,
    }: {
      taskId: string;
      patch: { dueAt?: string | null; startAt?: string | null };
    }) => updateProjectTask(projectId, taskId, patch),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
  });
}

export function useAddDependency(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { predecessorTaskId: string; successorTaskId: string }) =>
      apiFetch(`/v1/projects/${projectId}/dependencies`, { method: 'POST', body: input }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId, 'timeline'] });
    },
  });
}

export function useRemoveDependency(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { predecessorTaskId: string; successorTaskId: string }) =>
      apiFetch(
        `/v1/projects/${projectId}/dependencies/${input.predecessorTaskId}/${input.successorTaskId}`,
        { method: 'DELETE' },
      ),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId, 'timeline'] });
    },
  });
}
