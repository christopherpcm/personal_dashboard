import { format, isSameDay, isSameYear, isTomorrow, startOfDay } from 'date-fns';

export type DueKind = 'overdue' | 'today' | 'future';

export function dueKind(dueAtIso: string, now = new Date()): DueKind {
  const due = new Date(dueAtIso);
  if (isSameDay(due, now)) return 'today';
  return due < startOfDay(now) ? 'overdue' : 'future';
}

/** TickTick-style short due label: "4 May", "Today", "Tomorrow", "19 May 2025". */
export function formatDue(dueAtIso: string, now = new Date()): string {
  const due = new Date(dueAtIso);
  if (isSameDay(due, now)) return 'Today';
  if (isTomorrow(due)) return 'Tomorrow';
  return isSameYear(due, now) ? format(due, 'd MMM') : format(due, 'd MMM yyyy');
}
