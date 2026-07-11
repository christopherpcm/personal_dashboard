import type {
  ChecklistItem,
  Filter,
  FilterRules,
  Folder,
  List,
  Priority,
  SidebarCounts,
  Subtask,
  Tag,
  Task,
  TaskView,
} from './types';

/**
 * The seam between UI and persistence.
 *
 * `ApiDataSource` talks to the real `/v1` API (signed in + online);
 * `MockDataSource` keeps the shell usable offline. Components and query hooks
 * only ever see this interface.
 */
export interface TaskDataSource {
  /** Tasks for a sidebar view, unsorted; grouping/sorting is a UI concern. */
  getTasks(view: TaskView): Promise<Task[]>;
  /**
   * Wave 3 "My Work": open tasks assigned to me across all projects + my own
   * personal tasks that carry a due date. Grouping is a UI concern.
   */
  getMyWork(): Promise<Task[]>;
  /**
   * Scheduled tasks whose due date falls in [fromIso, toIso], with recurring
   * tasks expanded to one entry per in-window occurrence. Powers the calendar
   * and timeline views (plan.md §6.3/6.4).
   */
  getTasksInRange(fromIso: string, toIso: string): Promise<Task[]>;
  getTask(id: string): Promise<Task | undefined>;
  createTask(input: CreateTaskInput): Promise<Task>;
  updateTask(id: string, patch: UpdateTaskPatch): Promise<Task>;
  completeTask(id: string): Promise<Task>;
  /** Restart: done/wontdo -> open. */
  reopenTask(id: string): Promise<Task>;
  wontdoTask(id: string): Promise<Task>;
  /** Soft delete -> Trash. */
  deleteTask(id: string): Promise<void>;
  restoreTask(id: string): Promise<Task>;
  /** Bulk "Postpone" for the Overdue group. `toDate` is a local "YYYY-MM-DD". */
  postponeTasks(ids: string[], toDate: string): Promise<void>;
  /** Drag-sort within a container (midpoint insertion server-side). */
  reorderTask(id: string, ref: { afterId?: string; beforeId?: string }): Promise<Task>;

  createSubtask(taskId: string, title: string, parentSubtaskId?: string): Promise<Subtask>;
  updateSubtask(taskId: string, subtaskId: string, patch: SubtaskPatch): Promise<Subtask>;
  deleteSubtask(taskId: string, subtaskId: string): Promise<void>;

  createChecklistItem(taskId: string, text: string): Promise<ChecklistItem>;
  updateChecklistItem(taskId: string, itemId: string, patch: ChecklistPatch): Promise<ChecklistItem>;
  deleteChecklistItem(taskId: string, itemId: string): Promise<void>;

  getLists(): Promise<List[]>;
  createList(input: { name: string; color?: string; emoji?: string; folderId?: string }): Promise<List>;
  updateList(id: string, patch: ListPatch): Promise<List>;
  deleteList(id: string): Promise<void>;

  getFolders(): Promise<Folder[]>;
  createFolder(name: string): Promise<Folder>;
  updateFolder(id: string, patch: { name?: string }): Promise<Folder>;
  deleteFolder(id: string): Promise<void>;

  getTags(): Promise<Tag[]>;
  /** Same-name create returns the existing tag (server behavior). */
  createTag(input: { name: string; color?: string; parentTagId?: string }): Promise<Tag>;
  updateTag(id: string, patch: TagPatch): Promise<Tag>;
  deleteTag(id: string): Promise<void>;

  getFilters(): Promise<Filter[]>;
  createFilter(input: { name: string; rules: FilterRules }): Promise<Filter>;
  updateFilter(id: string, patch: { name?: string; rules?: FilterRules }): Promise<Filter>;
  deleteFilter(id: string): Promise<void>;

  getProjects(): Promise<{ id: string; name: string; key: string; color: string }[]>;
  getSidebarCounts(): Promise<SidebarCounts>;
}

export interface CreateTaskInput {
  title: string;
  listId?: string;
  priority?: Priority;
  dueAt?: string;
  startAt?: string;
  isAllDay?: boolean;
  tagIds?: string[];
  descriptionMd?: string;
  /** Wave 3: estimated duration in minutes. */
  durationMinutes?: number;
}

export interface UpdateTaskPatch {
  title?: string;
  descriptionMd?: string | null;
  priority?: Priority;
  /** null clears the due date. */
  dueAt?: string | null;
  /** null clears the start date. */
  startAt?: string | null;
  isAllDay?: boolean;
  /** null clears the recurrence rule. */
  recurrenceRrule?: string | null;
  listId?: string;
  status?: Task['status'];
  /** Replaces the full tag set. */
  tagIds?: string[];
  /** Wave 3: expected duration for auto-scheduling (minutes 1–1440); null clears it. */
  durationMinutes?: number | null;
}

export interface SubtaskPatch {
  title?: string;
  isDone?: boolean;
  parentSubtaskId?: string | null;
}

export interface ChecklistPatch {
  text?: string;
  isDone?: boolean;
}

export interface ListPatch {
  name?: string;
  color?: string | null;
  emoji?: string | null;
  folderId?: string | null;
}

export interface TagPatch {
  name?: string;
  color?: string | null;
  parentTagId?: string | null;
}
