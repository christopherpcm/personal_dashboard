/** Frontend view-model types for Wave 0. Wave 1 aligns these with packages/shared. */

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
  isAllDay: boolean;
  /** exactly one of listId | projectId is set */
  listId?: string;
  projectId?: string;
  tagIds: string[];
  subtasks: Subtask[];
  checklist: ChecklistItem[];
  sortOrder: number;
  completedAt?: string;
  createdAt: string;
}

export interface Subtask {
  id: string;
  title: string;
  isDone: boolean;
}

export interface ChecklistItem {
  id: string;
  text: string;
  isDone: boolean;
}

export interface List {
  id: string;
  name: string;
  color: string;
  emoji?: string;
  isInbox: boolean;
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
}

export interface Filter {
  id: string;
  name: string;
}

/** Smart-list style views the sidebar exposes. */
export type TaskView =
  | { kind: 'today' }
  | { kind: 'next7' }
  | { kind: 'inbox' }
  | { kind: 'list'; listId: string }
  | { kind: 'project'; projectId: string }
  | { kind: 'completed' }
  | { kind: 'trash' };

export interface SidebarCounts {
  today: number;
  next7: number;
  inbox: number;
  perList: Record<string, number>;
  perProject: Record<string, number>;
}
