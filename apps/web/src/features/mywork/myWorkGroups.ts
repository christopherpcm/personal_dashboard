import { isSameDay, isTomorrow, startOfDay } from 'date-fns';

import type { TaskGroupModel } from '../../components/main/TaskGroup';
import type { Task } from '../../data/types';

/**
 * Bucket My Work tasks into the standard Overdue / Today / Tomorrow / Upcoming
 * groups, plus a No Date group for undated assigned tasks. The backend already
 * returns only open tasks in the My Work set.
 */
export function buildMyWorkGroups(tasks: Task[]): TaskGroupModel[] {
  const now = new Date();
  const dueBefore = (t: Task) => t.dueAt && new Date(t.dueAt) < startOfDay(now);
  const isToday = (t: Task) => t.dueAt && isSameDay(new Date(t.dueAt), now);
  const isTom = (t: Task) => t.dueAt && isTomorrow(new Date(t.dueAt));

  const overdue = tasks.filter(dueBefore);
  const today = tasks.filter(isToday);
  const tomorrow = tasks.filter(isTom);
  const upcoming = tasks.filter(
    (t) => t.dueAt && !dueBefore(t) && !isToday(t) && !isTom(t),
  );
  const noDate = tasks.filter((t) => !t.dueAt);

  return [
    { id: 'overdue', label: 'Overdue', tasks: overdue, postponable: true },
    { id: 'today', label: 'Today', tasks: today },
    { id: 'tomorrow', label: 'Tomorrow', tasks: tomorrow },
    { id: 'upcoming', label: 'Upcoming', tasks: upcoming },
    { id: 'nodate', label: 'No Date', tasks: noDate },
  ];
}
