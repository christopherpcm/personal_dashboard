import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useDataSource } from './DataSourceContext';
import type { CreateTaskInput, UpdateTaskPatch } from './TaskDataSource';
import type { TaskView } from './types';

/** Stable key for a view so invalidation can target `['tasks']` broadly. */
export function viewKey(view: TaskView): unknown[] {
  return ['tasks', view];
}

export function useTasks(view: TaskView) {
  const ds = useDataSource();
  return useQuery({ queryKey: viewKey(view), queryFn: () => ds.getTasks(view) });
}

export function useTask(id: string | null) {
  const ds = useDataSource();
  return useQuery({
    queryKey: ['task', id],
    queryFn: () => ds.getTask(id as string),
    enabled: id !== null,
  });
}

export function useLists() {
  const ds = useDataSource();
  return useQuery({ queryKey: ['lists'], queryFn: () => ds.getLists() });
}

export function useProjects() {
  const ds = useDataSource();
  return useQuery({ queryKey: ['projects'], queryFn: () => ds.getProjects() });
}

export function useTags() {
  const ds = useDataSource();
  return useQuery({ queryKey: ['tags'], queryFn: () => ds.getTags() });
}

export function useFilters() {
  const ds = useDataSource();
  return useQuery({ queryKey: ['filters'], queryFn: () => ds.getFilters() });
}

export function useSidebarCounts() {
  const ds = useDataSource();
  return useQuery({ queryKey: ['sidebarCounts'], queryFn: () => ds.getSidebarCounts() });
}

function useInvalidateTasks() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['tasks'] });
    void qc.invalidateQueries({ queryKey: ['task'] });
    void qc.invalidateQueries({ queryKey: ['sidebarCounts'] });
  };
}

export function useCreateTask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: (input: CreateTaskInput) => ds.createTask(input),
    onSuccess: invalidate,
  });
}

export function useUpdateTask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateTaskPatch }) =>
      ds.updateTask(id, patch),
    onSuccess: invalidate,
  });
}

export function useToggleComplete() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) =>
      done ? ds.completeTask(id) : ds.reopenTask(id),
    onSuccess: invalidate,
  });
}

export function usePostponeTasks() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ ids, toDateIso }: { ids: string[]; toDateIso: string }) =>
      ds.postponeTasks(ids, toDateIso),
    onSuccess: invalidate,
  });
}
