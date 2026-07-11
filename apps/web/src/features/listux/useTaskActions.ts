import { addDays, format, startOfDay } from 'date-fns';

import { useDataSource } from '../../data/DataSourceContext';
import { useInvalidateTasks } from '../../data/hooks';
import type { Priority, Task } from '../../data/types';
import { shiftIsoByDays } from '../views/taskViewHelpers';
import { pushToast } from './toastStore';

const PRIORITY_LABEL: Record<Priority, string> = {
  high: 'High',
  med: 'Medium',
  low: 'Low',
  none: 'None',
};

function plural(n: number, word = 'task'): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function isOpen(t: Task): boolean {
  return t.status !== 'done' && t.status !== 'wontdo';
}

/** Build a due datetime for local calendar `dateKey`, keeping a source time. */
function composeDue(
  dateKey: string,
  sourceIso: string | undefined,
  allDay: boolean,
): { dueAt: string; isAllDay: boolean } {
  const [y, m, d] = dateKey.split('-').map(Number) as [number, number, number];
  const src = sourceIso ? new Date(sourceIso) : null;
  const local = new Date(
    y,
    m - 1,
    d,
    allDay ? 0 : (src?.getHours() ?? 9),
    allDay ? 0 : (src?.getMinutes() ?? 0),
    0,
    0,
  );
  return { dueAt: local.toISOString(), isAllDay: allDay };
}

/** "Due today" for a task, preserving its time-of-day when it has one. */
function todayDue(task: Task): { dueAt: string; isAllDay: boolean } {
  const allDay = task.dueAt ? task.isAllDay : true;
  const key = format(new Date(), 'yyyy-MM-dd');
  return composeDue(key, allDay ? undefined : task.dueAt, allDay);
}

/** "Due next week" (+7d), preserving time-of-day when the task has a due date. */
function nextWeekDue(task: Task): { dueAt: string; isAllDay: boolean } {
  if (task.dueAt) return { dueAt: shiftIsoByDays(task.dueAt, 7), isAllDay: task.isAllDay };
  const key = format(addDays(startOfDay(new Date()), 7), 'yyyy-MM-dd');
  return composeDue(key, undefined, true);
}

interface ActionOptions {
  /** Show an undo toast (default true). Keyboard quick-edits pass false. */
  toast?: boolean;
}

/**
 * Undoable task mutations for the list-UX bundle. Every reversible action can
 * push a bottom-center undo toast whose callback captures the exact prior state
 * (no refetch-guessing) and reverses via the existing inverse mutations.
 *
 * Batch endpoint is used where the data source exposes it (postpone); other
 * ops fan out as parallel single mutations, then invalidate once.
 */
export function useTaskActions() {
  const ds = useDataSource();
  const invalidate = useInvalidateTasks();

  async function completeTasks(tasks: Task[]) {
    const open = tasks.filter(isOpen);
    if (open.length === 0) return;
    const ids = open.map((t) => t.id);
    await Promise.all(ids.map((id) => ds.completeTask(id)));
    invalidate();
    pushToast({
      message: `${plural(ids.length)} completed`,
      onUndo: async () => {
        await Promise.all(ids.map((id) => ds.reopenTask(id)));
        invalidate();
      },
    });
  }

  async function wontdoTasks(tasks: Task[]) {
    const open = tasks.filter(isOpen);
    if (open.length === 0) return;
    const ids = open.map((t) => t.id);
    await Promise.all(ids.map((id) => ds.wontdoTask(id)));
    invalidate();
    pushToast({
      message: `${plural(ids.length)} marked won't do`,
      onUndo: async () => {
        await Promise.all(ids.map((id) => ds.reopenTask(id)));
        invalidate();
      },
    });
  }

  async function trashTasks(tasks: Task[]) {
    if (tasks.length === 0) return;
    const ids = tasks.map((t) => t.id);
    await Promise.all(ids.map((id) => ds.deleteTask(id)));
    invalidate();
    pushToast({
      message: `${plural(ids.length)} deleted`,
      onUndo: async () => {
        await Promise.all(ids.map((id) => ds.restoreTask(id)));
        invalidate();
      },
    });
  }

  /** Batch postpone (uses the batch endpoint). `toDate` is local "YYYY-MM-DD". */
  async function postponeTo(tasks: Task[], toDate: string, label = 'postponed') {
    if (tasks.length === 0) return;
    const prior = tasks.map((t) => ({ id: t.id, dueAt: t.dueAt ?? null, isAllDay: t.isAllDay }));
    await ds.postponeTasks(
      tasks.map((t) => t.id),
      toDate,
    );
    invalidate();
    pushToast({
      message: `${plural(tasks.length)} ${label}`,
      onUndo: async () => {
        await Promise.all(
          prior.map((p) => ds.updateTask(p.id, { dueAt: p.dueAt, isAllDay: p.isAllDay })),
        );
        invalidate();
      },
    });
  }

  async function setDue(
    tasks: Task[],
    compute: (t: Task) => { dueAt: string; isAllDay: boolean },
    label: string,
    { toast = true }: ActionOptions = {},
  ) {
    if (tasks.length === 0) return;
    const prior = tasks.map((t) => ({ id: t.id, dueAt: t.dueAt ?? null, isAllDay: t.isAllDay }));
    await Promise.all(
      tasks.map((t) => {
        const d = compute(t);
        return ds.updateTask(t.id, { dueAt: d.dueAt, isAllDay: d.isAllDay });
      }),
    );
    invalidate();
    if (toast)
      pushToast({
        message: `${plural(tasks.length)} due ${label}`,
        onUndo: async () => {
          await Promise.all(
            prior.map((p) => ds.updateTask(p.id, { dueAt: p.dueAt, isAllDay: p.isAllDay })),
          );
          invalidate();
        },
      });
  }

  function dueToday(tasks: Task[], opts?: ActionOptions) {
    return setDue(tasks, todayDue, 'today', opts);
  }

  function dueNextWeek(tasks: Task[], opts?: ActionOptions) {
    return setDue(tasks, nextWeekDue, 'next week', opts);
  }

  async function setPriority(tasks: Task[], priority: Priority, { toast = true }: ActionOptions = {}) {
    if (tasks.length === 0) return;
    const prior = tasks.map((t) => ({ id: t.id, priority: t.priority }));
    await Promise.all(tasks.map((t) => ds.updateTask(t.id, { priority })));
    invalidate();
    if (toast)
      pushToast({
        message: `Priority · ${PRIORITY_LABEL[priority]} (${plural(tasks.length)})`,
        onUndo: async () => {
          await Promise.all(prior.map((p) => ds.updateTask(p.id, { priority: p.priority })));
          invalidate();
        },
      });
  }

  async function moveToList(tasks: Task[], listId: string, listName?: string) {
    const movable = tasks.filter((t) => t.listId && t.listId !== listId);
    if (movable.length === 0) return;
    const prior = movable.map((t) => ({ id: t.id, listId: t.listId as string }));
    await Promise.all(movable.map((t) => ds.updateTask(t.id, { listId })));
    invalidate();
    pushToast({
      message: `${plural(movable.length)} moved${listName ? ` to ${listName}` : ''}`,
      onUndo: async () => {
        await Promise.all(prior.map((p) => ds.updateTask(p.id, { listId: p.listId })));
        invalidate();
      },
    });
  }

  async function addTag(tasks: Task[], tagId: string, tagName?: string) {
    const targets = tasks.filter((t) => !t.tagIds.includes(tagId));
    if (targets.length === 0) return;
    const prior = targets.map((t) => ({ id: t.id, tagIds: [...t.tagIds] }));
    await Promise.all(
      targets.map((t) => ds.updateTask(t.id, { tagIds: [...new Set([...t.tagIds, tagId])] })),
    );
    invalidate();
    pushToast({
      message: `Tagged ${plural(targets.length)}${tagName ? ` · #${tagName}` : ''}`,
      onUndo: async () => {
        await Promise.all(prior.map((p) => ds.updateTask(p.id, { tagIds: p.tagIds })));
        invalidate();
      },
    });
  }

  return {
    completeTasks,
    wontdoTasks,
    trashTasks,
    postponeTo,
    dueToday,
    dueNextWeek,
    setPriority,
    moveToList,
    addTag,
  };
}

export type TaskActions = ReturnType<typeof useTaskActions>;
