/**
 * Personal Timeline view (plan.md §6.3): Gantt-lite bars from start_at→due_at
 * on a day-grid. Dragging a bar moves both dates by whole days; dragging an
 * edge changes start/duration; a today-line marks now. Tasks with only a due
 * date render as single-day bars (resize-left gives them a start date).
 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, format, startOfDay } from 'date-fns';

import { useTasksInRange, useUpdateTask } from '../../data/hooks';
import type { List, Task } from '../../data/types';
import { GanttChart, type GanttCommit, type GanttItem } from './gantt/GanttChart';
import { isDone, taskColor } from './taskViewHelpers';

const WINDOW_DAYS = 28;

/** ISO for `day` keeping the local time-of-day of `sourceIso` (else `fallbackHour`). */
function isoOnDay(day: Date, sourceIso: string | undefined, fallbackHour: number): string {
  const src = sourceIso ? new Date(sourceIso) : null;
  const d = new Date(day);
  d.setHours(src ? src.getHours() : fallbackHour, src ? src.getMinutes() : 0, 0, 0);
  return d.toISOString();
}

export function TimelineView({
  lists,
  onOpenTask,
}: {
  lists: List[];
  onOpenTask: (id: string) => void;
}) {
  const update = useUpdateTask();
  const [offsetDays, setOffsetDays] = useState(0);

  const from = useMemo(
    () => addDays(startOfDay(new Date()), -7 + offsetDays),
    [offsetDays],
  );
  const to = useMemo(() => addDays(from, WINDOW_DAYS - 1), [from]);

  const { data: tasks } = useTasksInRange(
    from.toISOString(),
    new Date(to.getTime() + 86399999).toISOString(),
  );

  const rows = useMemo(() => {
    const scheduled = (tasks ?? []).filter((t) => t.dueAt && !t.occurrenceDate);
    // Recurring occurrences are calendar things; the timeline shows the task once.
    const recurringSeen = new Set<string>();
    const withRecurring = (tasks ?? []).filter((t) => {
      if (!t.occurrenceDate) return false;
      if (recurringSeen.has(t.id)) return false;
      recurringSeen.add(t.id);
      return true;
    });
    return [...scheduled, ...withRecurring].sort((a, b) => {
      const aStart = a.startAt ?? a.dueAt ?? '';
      const bStart = b.startAt ?? b.dueAt ?? '';
      return aStart.localeCompare(bStart);
    });
  }, [tasks]);

  const items: GanttItem[] = useMemo(
    () =>
      rows.map((t: Task) => ({
        id: t.id,
        title: t.title,
        start: t.startAt ? new Date(t.startAt) : null,
        end: t.dueAt ? new Date(t.dueAt) : null,
        color: taskColor(t, lists),
        done: isDone(t),
      })),
    [rows, lists],
  );

  // Recurring tasks move by their rule, not by drag.
  const readOnlyIds = useMemo(
    () => new Set(rows.filter((t) => t.recurrenceRrule).map((t) => t.id)),
    [rows],
  );

  function commit(id: string, c: GanttCommit) {
    const task = rows.find((t) => t.id === id);
    if (!task) return;
    if (c.kind === 'move') {
      update.mutate({
        id,
        patch: {
          dueAt: isoOnDay(c.endDay, task.dueAt, 17),
          ...(c.startDay ? { startAt: isoOnDay(c.startDay, task.startAt, 9) } : {}),
        },
      });
    } else if (c.kind === 'resize-start') {
      update.mutate({ id, patch: { startAt: isoOnDay(c.startDay, task.startAt, 9) } });
    } else {
      update.mutate({ id, patch: { dueAt: isoOnDay(c.endDay, task.dueAt, 17) } });
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex shrink-0 items-center gap-2">
        <span className="text-sm font-semibold text-text">
          {format(from, 'd MMM')} – {format(to, 'd MMM yyyy')}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            aria-label="Previous week"
            onClick={() => setOffsetDays((o) => o - 7)}
            className="rounded p-1 text-muted hover:bg-surface-hover hover:text-text"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            onClick={() => setOffsetDays(0)}
            className="rounded px-2 py-1 text-sm text-text hover:bg-surface-hover"
          >
            Today
          </button>
          <button
            aria-label="Next week"
            onClick={() => setOffsetDays((o) => o + 7)}
            className="rounded p-1 text-muted hover:bg-surface-hover hover:text-text"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <GanttChart
        items={items}
        from={from}
        to={to}
        onCommit={commit}
        onOpen={onOpenTask}
        readOnlyIds={readOnlyIds}
      />
      <p className="mt-1.5 shrink-0 text-[11px] text-faint">
        Drag a bar to move it; drag an edge to change duration. Recurring tasks follow their rule.
      </p>
    </div>
  );
}
