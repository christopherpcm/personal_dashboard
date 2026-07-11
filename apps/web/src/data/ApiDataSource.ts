import { ApiError, apiFetch } from '../lib/api/client';
import type {
  ChecklistPatch,
  CreateTaskInput,
  ListPatch,
  SubtaskPatch,
  TagPatch,
  TaskDataSource,
  UpdateTaskPatch,
} from './TaskDataSource';
import type {
  ChecklistItem,
  Filter,
  FilterRules,
  Folder,
  List,
  SidebarCounts,
  Subtask,
  Tag,
  Task,
  TaskView,
} from './types';

/**
 * Real `/v1` API implementation of TaskDataSource (plan.md §11).
 * Maps the wire JSON (snake-ish nulls, Date columns serialized to ISO) onto
 * the frontend view-model types (undefined instead of null).
 */

const browserTz = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

// ---------------------------------------------------------------------------
// Wire types (what the API actually returns) + mappers
// ---------------------------------------------------------------------------

interface WireSubtask {
  id: string;
  title: string;
  isDone: boolean;
  parentSubtaskId: string | null;
  sortOrder: number;
}

interface WireChecklistItem {
  id: string;
  text: string;
  isDone: boolean;
  sortOrder: number;
}

interface WireTask {
  id: string;
  title: string;
  descriptionMd: string | null;
  status: Task['status'];
  priority: Task['priority'];
  dueAt: string | null;
  startAt: string | null;
  isAllDay: boolean;
  durationMinutes: number | null;
  autoScheduled: boolean;
  listId: string | null;
  projectId: string | null;
  recurrenceRrule: string | null;
  repeatFrom: 'due' | 'completion';
  durationMinutes: number | null;
  occurrenceDate?: string;
  tagIds?: string[];
  subtasks?: WireSubtask[];
  checklist?: WireChecklistItem[];
  sortOrder: number;
  completedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

interface WireList {
  id: string;
  name: string;
  color: string | null;
  emoji: string | null;
  folderId: string | null;
  isInbox: boolean;
  sortOrder: number;
}

interface WireFolder {
  id: string;
  name: string;
  sortOrder: number;
}

interface WireTag {
  id: string;
  name: string;
  color: string | null;
  parentTagId: string | null;
}

interface WireFilter {
  id: string;
  name: string;
  rules: FilterRules | null;
}

const opt = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);

function mapSubtask(w: WireSubtask): Subtask {
  return {
    id: w.id,
    title: w.title,
    isDone: w.isDone,
    parentSubtaskId: opt(w.parentSubtaskId),
    sortOrder: w.sortOrder,
  };
}

function mapChecklistItem(w: WireChecklistItem): ChecklistItem {
  return { id: w.id, text: w.text, isDone: w.isDone, sortOrder: w.sortOrder };
}

function mapTask(w: WireTask): Task {
  return {
    id: w.id,
    title: w.title,
    descriptionMd: w.descriptionMd ?? '',
    status: w.status,
    priority: w.priority,
    dueAt: opt(w.dueAt),
    startAt: opt(w.startAt),
    isAllDay: w.isAllDay,
    durationMinutes: opt(w.durationMinutes),
    autoScheduled: w.autoScheduled ?? false,
    listId: opt(w.listId),
    projectId: opt(w.projectId),
    recurrenceRrule: opt(w.recurrenceRrule),
    repeatFrom: w.repeatFrom,
    durationMinutes: opt(w.durationMinutes),
    occurrenceDate: w.occurrenceDate,
    tagIds: w.tagIds ?? [],
    subtasks: (w.subtasks ?? []).map(mapSubtask),
    checklist: (w.checklist ?? []).map(mapChecklistItem),
    sortOrder: w.sortOrder,
    completedAt: opt(w.completedAt),
    deletedAt: opt(w.deletedAt),
    createdAt: w.createdAt,
  };
}

function mapList(w: WireList): List {
  return {
    id: w.id,
    name: w.name,
    color: w.color ?? '#8A8A8A',
    emoji: opt(w.emoji),
    folderId: opt(w.folderId),
    isInbox: w.isInbox,
    sortOrder: w.sortOrder,
  };
}

function mapTag(w: WireTag): Tag {
  return { id: w.id, name: w.name, color: w.color ?? '#8A8A8A', parentTagId: opt(w.parentTagId) };
}

function mapFilter(w: WireFilter): Filter {
  return { id: w.id, name: w.name, rules: w.rules ?? { combinator: 'and', conditions: [] } };
}

function viewParam(view: TaskView): string {
  switch (view.kind) {
    case 'list':
      return `list:${view.listId}`;
    case 'tag':
      return `tag:${view.tagId}`;
    case 'filter':
      return `filter:${view.filterId}`;
    case 'project':
      // No dedicated backend view yet (projects wave) — fetch all + filter.
      return 'all';
    default:
      return view.kind;
  }
}

/** Strip undefined values so PATCH bodies only carry intended fields. */
function compact<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

export class ApiDataSource implements TaskDataSource {
  async getTasks(view: TaskView): Promise<Task[]> {
    const params = new URLSearchParams({ view: viewParam(view), tz: browserTz() });
    const res = await apiFetch<{ tasks: WireTask[] }>(`/v1/tasks?${params.toString()}`);
    const tasks = res.tasks.map(mapTask);
    return view.kind === 'project' ? tasks.filter((t) => t.projectId === view.projectId) : tasks;
  }

  async getMyWork(): Promise<Task[]> {
    const params = new URLSearchParams({ view: 'mywork', tz: browserTz() });
    const res = await apiFetch<{ tasks: WireTask[] }>(`/v1/tasks?${params.toString()}`);
    return res.tasks.map(mapTask);
  }

  async getTasksInRange(fromIso: string, toIso: string): Promise<Task[]> {
    const params = new URLSearchParams({
      view: 'range',
      from: fromIso,
      to: toIso,
      tz: browserTz(),
    });
    const res = await apiFetch<{ tasks: WireTask[] }>(`/v1/tasks?${params.toString()}`);
    return res.tasks.map(mapTask);
  }

  async getTask(id: string): Promise<Task | undefined> {
    try {
      const res = await apiFetch<{ task: WireTask }>(`/v1/tasks/${id}`);
      return mapTask(res.task);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return undefined;
      throw err;
    }
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    const res = await apiFetch<{ task: WireTask }>('/v1/tasks', {
      method: 'POST',
      body: compact(input),
    });
    return mapTask(res.task);
  }

  async updateTask(id: string, patch: UpdateTaskPatch): Promise<Task> {
    const res = await apiFetch<{ task: WireTask }>(`/v1/tasks/${id}`, {
      method: 'PATCH',
      body: compact(patch),
    });
    return mapTask(res.task);
  }

  private async taskAction(id: string, action: 'complete' | 'wontdo' | 'restart' | 'restore') {
    const res = await apiFetch<{ task: WireTask }>(`/v1/tasks/${id}/${action}`, { method: 'POST' });
    return mapTask(res.task);
  }

  completeTask(id: string): Promise<Task> {
    return this.taskAction(id, 'complete');
  }

  reopenTask(id: string): Promise<Task> {
    return this.taskAction(id, 'restart');
  }

  wontdoTask(id: string): Promise<Task> {
    return this.taskAction(id, 'wontdo');
  }

  async deleteTask(id: string): Promise<void> {
    await apiFetch(`/v1/tasks/${id}`, { method: 'DELETE' });
  }

  restoreTask(id: string): Promise<Task> {
    return this.taskAction(id, 'restore');
  }

  async postponeTasks(ids: string[], toDate: string): Promise<void> {
    if (ids.length === 0) return;
    await apiFetch(`/v1/tasks/batch?tz=${encodeURIComponent(browserTz())}`, {
      method: 'POST',
      body: { op: 'postpone', ids, toDate },
    });
  }

  async reorderTask(id: string, ref: { afterId?: string; beforeId?: string }): Promise<Task> {
    const res = await apiFetch<{ task: WireTask }>(`/v1/tasks/${id}/reorder`, {
      method: 'POST',
      body: compact(ref),
    });
    return mapTask(res.task);
  }

  // -- Subtasks ---------------------------------------------------------------

  async createSubtask(taskId: string, title: string, parentSubtaskId?: string): Promise<Subtask> {
    const res = await apiFetch<{ subtask: WireSubtask }>(`/v1/tasks/${taskId}/subtasks`, {
      method: 'POST',
      body: compact({ title, parentSubtaskId }),
    });
    return mapSubtask(res.subtask);
  }

  async updateSubtask(taskId: string, subtaskId: string, patch: SubtaskPatch): Promise<Subtask> {
    const res = await apiFetch<{ subtask: WireSubtask }>(
      `/v1/tasks/${taskId}/subtasks/${subtaskId}`,
      { method: 'PATCH', body: compact(patch) },
    );
    return mapSubtask(res.subtask);
  }

  async deleteSubtask(taskId: string, subtaskId: string): Promise<void> {
    await apiFetch(`/v1/tasks/${taskId}/subtasks/${subtaskId}`, { method: 'DELETE' });
  }

  // -- Checklist ---------------------------------------------------------------

  async createChecklistItem(taskId: string, text: string): Promise<ChecklistItem> {
    const res = await apiFetch<{ item: WireChecklistItem }>(`/v1/tasks/${taskId}/checklist`, {
      method: 'POST',
      body: { text },
    });
    return mapChecklistItem(res.item);
  }

  async updateChecklistItem(
    taskId: string,
    itemId: string,
    patch: ChecklistPatch,
  ): Promise<ChecklistItem> {
    const res = await apiFetch<{ item: WireChecklistItem }>(
      `/v1/tasks/${taskId}/checklist/${itemId}`,
      { method: 'PATCH', body: compact(patch) },
    );
    return mapChecklistItem(res.item);
  }

  async deleteChecklistItem(taskId: string, itemId: string): Promise<void> {
    await apiFetch(`/v1/tasks/${taskId}/checklist/${itemId}`, { method: 'DELETE' });
  }

  // -- Lists -------------------------------------------------------------------

  async getLists(): Promise<List[]> {
    const res = await apiFetch<{ lists: WireList[] }>('/v1/lists');
    return res.lists.map(mapList);
  }

  async createList(input: {
    name: string;
    color?: string;
    emoji?: string;
    folderId?: string;
  }): Promise<List> {
    const res = await apiFetch<{ list: WireList }>('/v1/lists', {
      method: 'POST',
      body: compact(input),
    });
    return mapList(res.list);
  }

  async updateList(id: string, patch: ListPatch): Promise<List> {
    const res = await apiFetch<{ list: WireList }>(`/v1/lists/${id}`, {
      method: 'PATCH',
      body: compact(patch),
    });
    return mapList(res.list);
  }

  async deleteList(id: string): Promise<void> {
    await apiFetch(`/v1/lists/${id}`, { method: 'DELETE' });
  }

  // -- Folders -----------------------------------------------------------------

  async getFolders(): Promise<Folder[]> {
    const res = await apiFetch<{ folders: WireFolder[] }>('/v1/folders');
    return res.folders;
  }

  async createFolder(name: string): Promise<Folder> {
    const res = await apiFetch<{ folder: WireFolder }>('/v1/folders', {
      method: 'POST',
      body: { name },
    });
    return res.folder;
  }

  async updateFolder(id: string, patch: { name?: string }): Promise<Folder> {
    const res = await apiFetch<{ folder: WireFolder }>(`/v1/folders/${id}`, {
      method: 'PATCH',
      body: compact(patch),
    });
    return res.folder;
  }

  async deleteFolder(id: string): Promise<void> {
    await apiFetch(`/v1/folders/${id}`, { method: 'DELETE' });
  }

  // -- Tags --------------------------------------------------------------------

  async getTags(): Promise<Tag[]> {
    const res = await apiFetch<{ tags: WireTag[] }>('/v1/tags');
    return res.tags.map(mapTag);
  }

  async createTag(input: { name: string; color?: string; parentTagId?: string }): Promise<Tag> {
    const res = await apiFetch<{ tag: WireTag }>('/v1/tags', {
      method: 'POST',
      body: compact(input),
    });
    return mapTag(res.tag);
  }

  async updateTag(id: string, patch: TagPatch): Promise<Tag> {
    const res = await apiFetch<{ tag: WireTag }>(`/v1/tags/${id}`, {
      method: 'PATCH',
      body: compact(patch),
    });
    return mapTag(res.tag);
  }

  async deleteTag(id: string): Promise<void> {
    await apiFetch(`/v1/tags/${id}`, { method: 'DELETE' });
  }

  // -- Filters -----------------------------------------------------------------

  async getFilters(): Promise<Filter[]> {
    const res = await apiFetch<{ filters: WireFilter[] }>('/v1/filters');
    return res.filters.map(mapFilter);
  }

  async createFilter(input: { name: string; rules: FilterRules }): Promise<Filter> {
    const res = await apiFetch<{ filter: WireFilter }>('/v1/filters', {
      method: 'POST',
      body: input,
    });
    return mapFilter(res.filter);
  }

  async updateFilter(
    id: string,
    patch: { name?: string; rules?: FilterRules },
  ): Promise<Filter> {
    const res = await apiFetch<{ filter: WireFilter }>(`/v1/filters/${id}`, {
      method: 'PATCH',
      body: compact(patch),
    });
    return mapFilter(res.filter);
  }

  async deleteFilter(id: string): Promise<void> {
    await apiFetch(`/v1/filters/${id}`, { method: 'DELETE' });
  }

  // -- Misc --------------------------------------------------------------------

  async getProjects(): Promise<{ id: string; name: string; key: string; color: string }[]> {
    // Project routes belong to the projects wave; the sidebar section renders
    // empty until they land. 404 (route absent) degrades to [].
    try {
      const res = await apiFetch<{
        projects: { id: string; name: string; key: string; color: string | null }[];
      }>('/v1/projects');
      return res.projects.map((p) => ({ ...p, color: p.color ?? '#4772FA' }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return [];
      throw err;
    }
  }

  async getSidebarCounts(): Promise<SidebarCounts> {
    const res = await apiFetch<{ counts: SidebarCounts }>(
      `/v1/sidebar/counts?tz=${encodeURIComponent(browserTz())}`,
    );
    return res.counts;
  }
}
