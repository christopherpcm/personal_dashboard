import type { Filter, List, Project, SidebarCounts, Tag, Task, TaskView } from './types';

/**
 * The seam between UI and persistence.
 *
 * Wave 0 ships `MockDataSource` (seeded in-memory data).
 * Wave 1 adds `ApiDataSource` (built on lib/api/client.ts) and swaps it in via
 * `DataSourceProvider` — components and query hooks stay untouched.
 */
export interface TaskDataSource {
  /** Tasks for a sidebar view, unsorted; grouping/sorting is a UI concern. */
  getTasks(view: TaskView): Promise<Task[]>;
  getTask(id: string): Promise<Task | undefined>;
  createTask(input: CreateTaskInput): Promise<Task>;
  updateTask(id: string, patch: UpdateTaskPatch): Promise<Task>;
  completeTask(id: string): Promise<Task>;
  reopenTask(id: string): Promise<Task>;
  /** Bulk "Postpone" for the Overdue group — moves due dates to today. */
  postponeTasks(ids: string[], toDateIso: string): Promise<void>;

  getLists(): Promise<List[]>;
  getProjects(): Promise<Project[]>;
  getTags(): Promise<Tag[]>;
  getFilters(): Promise<Filter[]>;
  getSidebarCounts(): Promise<SidebarCounts>;
}

export interface CreateTaskInput {
  title: string;
  listId: string;
  priority?: Task['priority'];
  dueAt?: string;
}

export type UpdateTaskPatch = Partial<
  Pick<Task, 'title' | 'descriptionMd' | 'priority' | 'dueAt' | 'listId' | 'status'>
>;
