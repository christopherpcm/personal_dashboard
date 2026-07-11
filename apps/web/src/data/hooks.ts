import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useDataSource } from './DataSourceContext';
import type {
  ChecklistPatch,
  CreateTaskInput,
  ListPatch,
  SubtaskPatch,
  TagPatch,
  UpdateTaskPatch,
} from './TaskDataSource';
import type { FilterRules, TaskView } from './types';

/** Stable key for a view so invalidation can target `['tasks']` broadly. */
export function viewKey(view: TaskView): unknown[] {
  return ['tasks', view];
}

export function useTasks(view: TaskView) {
  const ds = useDataSource();
  return useQuery({ queryKey: viewKey(view), queryFn: () => ds.getTasks(view) });
}

/** Wave 3 "My Work" — assigned-to-me + dated personal tasks across projects. */
export function useMyWork() {
  const ds = useDataSource();
  return useQuery({ queryKey: ['tasks', 'mywork'], queryFn: () => ds.getMyWork() });
}

/** Scheduled tasks within [fromIso, toIso] (calendar/timeline range view). */
export function useTasksInRange(fromIso: string, toIso: string, enabled = true) {
  const ds = useDataSource();
  return useQuery({
    queryKey: ['tasks', 'range', fromIso, toIso],
    queryFn: () => ds.getTasksInRange(fromIso, toIso),
    enabled,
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
  return useQuery({ queryKey: ['lists'], queryFn: () => ds.getLists() });
}

export function useFolders() {
  const ds = useDataSource();
  return useQuery({ queryKey: ['folders'], queryFn: () => ds.getFolders() });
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
// Subtask / checklist mutations
// ---------------------------------------------------------------------------

export function useCreateSubtask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({
      taskId,
      title,
      parentSubtaskId,
    }: {
      taskId: string;
      title: string;
      parentSubtaskId?: string;
    }) => ds.createSubtask(taskId, title, parentSubtaskId),
    onSuccess: invalidate,
  });
}

export function useUpdateSubtask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({
      taskId,
      subtaskId,
      patch,
    }: {
      taskId: string;
      subtaskId: string;
      patch: SubtaskPatch;
    }) => ds.updateSubtask(taskId, subtaskId, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteSubtask() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ taskId, subtaskId }: { taskId: string; subtaskId: string }) =>
      ds.deleteSubtask(taskId, subtaskId),
    onSuccess: invalidate,
  });
}

export function useCreateChecklistItem() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ taskId, text }: { taskId: string; text: string }) =>
      ds.createChecklistItem(taskId, text),
    onSuccess: invalidate,
  });
}

export function useUpdateChecklistItem() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({
      taskId,
      itemId,
      patch,
    }: {
      taskId: string;
      itemId: string;
      patch: ChecklistPatch;
    }) => ds.updateChecklistItem(taskId, itemId, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteChecklistItem() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ taskId, itemId }: { taskId: string; itemId: string }) =>
      ds.deleteChecklistItem(taskId, itemId),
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
