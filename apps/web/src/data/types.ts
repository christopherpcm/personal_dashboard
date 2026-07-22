/** Frontend view-model types, aligned with the `/v1` task-domain JSON (Wave 1). */

export type Priority = 'none' | 'low' | 'med' | 'high';
export type TaskStatus = 'open' | 'in_progress' | 'review' | 'done' | 'wontdo';

export interface Task {
  id: string;
  title: string;
  descriptionMd: string;
  status: TaskStatus;
  priority: Priority;
  /** ISO datetime; undefined = no due date */
  dueAt?: string;
  /** ISO datetime; the start of a scheduled task (drives the timeline bars). */
  startAt?: string;
  isAllDay: boolean;
  /** Wave 3: expected duration for auto-scheduling (minutes); undefined = unsized. */
  durationMinutes?: number;
  /** Wave 3: this placement was made by the auto-scheduler. */
  autoScheduled?: boolean;
  /** exactly one of listId | projectId is set */
  listId?: string;
  projectId?: string;
  /** RRULE text when the task recurs. */
  recurrenceRrule?: string;
  repeatFrom?: 'due' | 'completion';
  /** Set on entries expanded from a recurring rule ("YYYY-MM-DD"). */
  occurrenceDate?: string;
  tagIds: string[];
  /** Parent task id when this task is a subtask; null/undefined for top-level. */
  parentTaskId?: string | null;
  /** Number of subtasks (present on list + detail responses). */
  subtaskCount?: number;
  /** Number of completed subtasks (present on list + detail responses). */
  subtaskDoneCount?: number;
  /** Full subtask objects; only present on single-task GET responses. */
  subtasks?: Task[];
  sortOrder: number;
  completedAt?: string;
  /** Set when the task sits in the Trash. */
  deletedAt?: string;
  createdAt: string;
}

export interface List {
  id: string;
  name: string;
  color: string;
  emoji?: string;
  folderId?: string;
  isInbox: boolean;
  sortOrder: number;
}

export interface Folder {
  id: string;
  name: string;
  sortOrder: number;
}

export interface Project {
  id: string;
  name: string;
  key: string;
  color: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  parentTagId?: string;
}

/** Custom smart-list rules (mirrors @flowtick/shared filterRulesSchema). */
export interface FilterRules {
  combinator: 'and' | 'or';
  conditions: FilterCondition[];
}

export type FilterCondition =
  | { field: 'list'; listIds: string[] }
  | { field: 'tag'; tagIds: string[] }
  | { field: 'priority'; priorities: Priority[] }
  | { field: 'date'; preset: 'today' | 'tomorrow' | 'next7' | 'overdue' | 'nodate' }
  | { field: 'keyword'; keyword: string };

export interface Filter {
  id: string;
  name: string;
  rules: FilterRules;
}

/** Smart-list style views the sidebar exposes (+ 'all': every active task). */
export type TaskView =
  | { kind: 'today' }
  | { kind: 'next7' }
  | { kind: 'inbox' }
  | { kind: 'all' }
  | { kind: 'list'; listId: string }
  | { kind: 'project'; projectId: string }
  | { kind: 'tag'; tagId: string }
  | { kind: 'filter'; filterId: string }
  | { kind: 'completed' }
  | { kind: 'trash' };

export interface SidebarCounts {
  today: number;
  next7: number;
  inbox: number;
  /** Wave 3: My Work total (assigned to me + my dated personal tasks). */
  mywork: number;
  perList: Record<string, number>;
  perProject: Record<string, number>;
  perTag: Record<string, number>;
}
