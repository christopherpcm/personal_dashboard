/**
 * Shared helpers for the personal task views (Kanban / Calendar / Timeline /
 * Matrix). Colors resolve to the §10.2 tokens; sorting mirrors the sort control.
 */
import type { List, Priority, Task, TaskStatus, TaskView } from '../../data/types';
import type { SortMode } from '../../store/uiStore';

/** Stable id for a view — used to key per-view UI state (mode/sort/collapse). */
export function viewIdOf(view: TaskView): string {
  switch (view.kind) {
    case 'list':
      return `list:${view.listId}`;
    case 'project':
      return `project:${view.projectId}`;
    case 'tag':
      return `tag:${view.tagId}`;
    case 'filter':
      return `filter:${view.filterId}`;
    default:
      return view.kind;
  }
}

/** Views that expose the view switcher + sort control (plan.md §6.3). */
export function supportsViewModes(view: TaskView): boolean {
  return (
    view.kind === 'today' ||
    view.kind === 'next7' ||
    view.kind === 'inbox' ||
    view.kind === 'list' ||
    view.kind === 'tag' ||
    view.kind === 'filter'
  );
}

export function isDone(t: Task): boolean {
  return t.status === 'done' || t.status === 'wontdo';
}

/** Kanban status columns (fixed v1 set; wontdo lives outside the board). */
export const KANBAN_STATUSES: { value: TaskStatus; label: string }[] = [
  { value: 'open', label: 'To Do' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'review', label: 'Review' },
  { value: 'done', label: 'Done' },
];

export const PRIORITY_COLUMNS: { value: Priority; label: string }[] = [
  { value: 'high', label: 'High' },
  { value: 'med', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'None' },
];

/** Priority → CSS variable colour (matches the priority flag tokens). */
export const PRIORITY_COLOR: Record<Priority, string> = {
  high: 'var(--p-high)',
  med: 'var(--p-med)',
  low: 'var(--p-low)',
  none: 'var(--text-muted)',
};

const PRIORITY_RANK: Record<Priority, number> = { high: 0, med: 1, low: 2, none: 3 };

/** The list/tag colour that tints a task's calendar/timeline bar. */
export function taskColor(task: Task, lists: List[]): string {
  if (task.listId) {
    const l = lists.find((x) => x.id === task.listId);
    if (l?.color) return l.color;
  }
  return '#4772FA';
}

/** Apply a sort mode without mutating the input array. */
export function sortTasks(tasks: Task[], mode: SortMode): Task[] {
  const copy = [...tasks];
  switch (mode) {
    case 'due':
      return copy.sort((a, b) => {
        if (!a.dueAt && !b.dueAt) return 0;
        if (!a.dueAt) return 1;
        if (!b.dueAt) return -1;
        return a.dueAt.localeCompare(b.dueAt);
      });
    case 'priority':
      return copy.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    case 'title':
      return copy.sort((a, b) => a.title.localeCompare(b.title));
    case 'default':
    default:
      return copy.sort((a, b) => a.sortOrder - b.sortOrder);
  }
}

/** Add `days` to an ISO datetime, preserving the time-of-day. */
export function shiftIsoByDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

/** Compose an ISO datetime for local calendar date `yyyy-MM-dd`, keeping the
 *  time-of-day of `sourceIso` when provided (else 9am local). */
export function isoForDateKeepingTime(dateKey: string, sourceIso?: string): string {
  const [y, m, d] = dateKey.split('-').map(Number) as [number, number, number];
  const src = sourceIso ? new Date(sourceIso) : null;
  const local = new Date(
    y,
    m - 1,
    d,
    src ? src.getHours() : 9,
    src ? src.getMinutes() : 0,
    0,
    0,
  );
  return local.toISOString();
}
