import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useDataSource } from './DataSourceContext';
import { useWorkspaceStore } from '../store/workspaceStore';
import type {
  CreateTaskInput,
  ListPatch,
  TagPatch,
  UpdateTaskPatch,
} from './TaskDataSource';
import type { FilterRules, TaskView } from './types';

/**
 * Every query below hits a workspace-scoped endpoint, which 400s
 * (`workspace_header_missing`) unless the api client can attach X-Workspace-Id.
 * On a FRESH sign-in the workspace store is still empty when these mount — the
 * id only lands once /v1/me resolves — so without this gate the first render
 * fires a burst of header-less requests that all fail. They recover on refetch,
 * which is why the UI still populates, but it is a wall of console errors that
 * makes real problems hard to see. ProjectPage.tsx already guards this way; the
 * shared hooks never did.
 *
 * (Returning visits looked fine because the store rehydrates synchronously from
 * localStorage, so the id is present before the first request.)
 */
export function useWorkspaceReady(): boolean {
  return useWorkspaceStore((s) => s.activeWorkspaceId !== null);
}

/** Stable key for a view so invalidation can target `['tasks']` broadly. */
export function viewKey(view: TaskView): unknown[] {
  return ['tasks', view];
}

export function useTasks(view: TaskView) {
  const ds = useDataSource();
  const ready = useWorkspaceReady();
  return useQuery({ queryKey: viewKey(view), queryFn: () => ds.getTasks(view), enabled: ready });
}

/** Wave 3 "My Work" — assigned-to-me + dated personal tasks across projects. */
export function useMyWork() {
  const ds = useDataSource();
  const ready = useWorkspaceReady();
  return useQuery({ queryKey: ['tasks', 'mywork'], queryFn: () => ds.getMyWork(), enabled: ready });
}

/** Scheduled tasks within [fromIso, toIso] (calendar/timeline range view). */
export function useTasksInRange(fromIso: string, toIso: string, enabled = true) {
  const ds = useDataSource();
  const ready = useWorkspaceReady();
  return useQuery({
    queryKey: ['tasks', 'range', fromIso, toIso],
    queryFn: () => ds.getTasksInRange(fromIso, toIso),
    // caller's own gate AND workspace readiness — both must hold
    enabled: ready && enabled,
  });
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
  const ready = useWorkspaceReady();
  return useQuery({ queryKey: ['lists'], queryFn: () => ds.getLists(), enabled: ready });
}

export function useFolders() {
  const ds = useDataSource();
  const ready = useWorkspaceReady();
  return useQuery({ queryKey: ['folders'], queryFn: () => ds.getFolders(), enabled: ready });
}

export function useProjects() {
  const ds = useDataSource();
  const ready = useWorkspaceReady();
  return useQuery({ queryKey: ['projects'], queryFn: () => ds.getProjects(), enabled: ready });
}

export function useTags() {
  const ds = useDataSource();
  const ready = useWorkspaceReady();
  return useQuery({ queryKey: ['tags'], queryFn: () => ds.getTags(), enabled: ready });
}

export function useFilters() {
  const ds = useDataSource();
  const ready = useWorkspaceReady();
  return useQuery({ queryKey: ['filters'], queryFn: () => ds.getFilters(), enabled: ready });
}

export function useSidebarCounts() {
  const ds = useDataSource();
  const ready = useWorkspaceReady();
  return useQuery({ queryKey: ['sidebarCounts'], queryFn: () => ds.getSidebarCounts(), enabled: ready });
}

// ---------------------------------------------------------------------------
// Invalidation helpers
// ---------------------------------------------------------------------------

export function useInvalidateTasks() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['tasks'] });
    void qc.invalidateQueries({ queryKey: ['task'] });
    void qc.invalidateQueries({ queryKey: ['sidebarCounts'] });
  };
}

function useInvalidateOrganize(key: 'lists' | 'folders' | 'tags' | 'filters') {
  const qc = useQueryClient();
  const invalidateTasks = useInvalidateTasks();
  return () => {
    void qc.invalidateQueries({ queryKey: [key] });
    invalidateTasks();
  };
}

// ---------------------------------------------------------------------------
// Task mutations
// ---------------------------------------------------------------------------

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

export function useWontdoTask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({ mutationFn: (id: string) => ds.wontdoTask(id), onSuccess: invalidate });
}

export function useDeleteTask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({ mutationFn: (id: string) => ds.deleteTask(id), onSuccess: invalidate });
}

export function useRestoreTask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({ mutationFn: (id: string) => ds.restoreTask(id), onSuccess: invalidate });
}

export function usePostponeTasks() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ ids, toDate }: { ids: string[]; toDate: string }) =>
      ds.postponeTasks(ids, toDate),
    onSuccess: invalidate,
  });
}

export function useReorderTask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ id, afterId, beforeId }: { id: string; afterId?: string; beforeId?: string }) =>
      ds.reorderTask(id, { afterId, beforeId }),
    onSuccess: invalidate,
  });
}

// ---------------------------------------------------------------------------
// List / folder / tag / filter mutations
// ---------------------------------------------------------------------------

export function useCreateList() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('lists');
  return useMutation({
    mutationFn: (input: { name: string; color?: string; emoji?: string; folderId?: string }) =>
      ds.createList(input),
    onSuccess: invalidate,
  });
}

export function useUpdateList() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('lists');
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ListPatch }) => ds.updateList(id, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteList() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('lists');
  return useMutation({ mutationFn: (id: string) => ds.deleteList(id), onSuccess: invalidate });
}

export function useCreateFolder() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('folders');
  return useMutation({ mutationFn: (name: string) => ds.createFolder(name), onSuccess: invalidate });
}

export function useUpdateFolder() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('folders');
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => ds.updateFolder(id, { name }),
    onSuccess: invalidate,
  });
}

export function useDeleteFolder() {
  const ds = useDataSource();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => ds.deleteFolder(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['folders'] });
      void qc.invalidateQueries({ queryKey: ['lists'] });
    },
  });
}

export function useCreateTag() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('tags');
  return useMutation({
    mutationFn: (input: { name: string; color?: string; parentTagId?: string }) =>
      ds.createTag(input),
    onSuccess: invalidate,
  });
}

export function useUpdateTag() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('tags');
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: TagPatch }) => ds.updateTag(id, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteTag() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('tags');
  return useMutation({ mutationFn: (id: string) => ds.deleteTag(id), onSuccess: invalidate });
}

export function useCreateFilter() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('filters');
  return useMutation({
    mutationFn: (input: { name: string; rules: FilterRules }) => ds.createFilter(input),
    onSuccess: invalidate,
  });
}

export function useUpdateFilter() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('filters');
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: { name?: string; rules?: FilterRules };
    }) => ds.updateFilter(id, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteFilter() {
  const ds = useDataSource();
  const invalidate = useInvalidateOrganize('filters');
  return useMutation({ mutationFn: (id: string) => ds.deleteFilter(id), onSuccess: invalidate });
}
