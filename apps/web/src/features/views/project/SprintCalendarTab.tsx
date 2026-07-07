/**
 * Sprint Calendar tab (plan.md §7.4): the selected/active sprint's tasks on a
 * FullCalendar month/week grid by start/due; drag to reschedule (PATCH via the
 * project task endpoint); tasks outside the sprint window are flagged with a
 * warning ring + tooltip. Styling matches §10.3 (same .ft-calendar skin).
 */
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import type { EventContentArg, EventDropArg, EventInput } from '@fullcalendar/core';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { addDays, format, startOfDay } from 'date-fns';

import type { ApiSprint, ProjectTask } from '../../projects/types';
import { useProjectTimeline, useUpdateProjectTaskDates } from './useProjectTimeline';
import '../calendar.css';

/** True when any scheduled part of the task falls outside the sprint window. */
export function outsideSprintWindow(task: ProjectTask, sprint: ApiSprint): boolean {
  if (!sprint.startDate || !sprint.endDate) return false;
  const winStart = startOfDay(new Date(sprint.startDate)).getTime();
  const winEnd = startOfDay(addDays(new Date(sprint.endDate), 1)).getTime() - 1;
  const points = [task.startAt, task.dueAt]
    .filter((p): p is string => p !== null)
    .map((p) => new Date(p).getTime());
  return points.some((p) => p < winStart || p > winEnd);
}

function sprintEvents(tasks: ProjectTask[], sprint: ApiSprint): EventInput[] {
  return tasks
    .filter((t) => t.dueAt || t.startAt)
    .map((t) => {
      const start = t.startAt ?? t.dueAt;
      const multiDay =
        t.startAt &&
        t.dueAt &&
        startOfDay(new Date(t.startAt)).getTime() !== startOfDay(new Date(t.dueAt)).getTime();
      const flagged = outsideSprintWindow(t, sprint);
      const done = t.status === 'done' || t.status === 'wontdo';
      return {
        id: t.id,
        title: t.title,
        start: start as string,
        // FullCalendar all-day end is exclusive → +1 day past the due date.
        ...(multiDay
          ? {
              end: addDays(startOfDay(new Date(t.dueAt as string)), 1).toISOString(),
              allDay: true,
            }
          : {}),
        editable: !done,
        classNames: [...(done ? ['ft-event-done'] : []), ...(flagged ? ['ft-event-flagged'] : [])],
        extendedProps: {
          taskId: t.id,
          color: flagged ? 'var(--warning)' : 'var(--accent)',
          flagged,
        },
      } satisfies EventInput;
    });
}

function renderEvent(arg: EventContentArg) {
  const timeLabel =
    !arg.event.allDay && arg.event.start ? format(arg.event.start, 'h:mm a') : '';
  return (
    <div className="flex min-w-0 items-center gap-1">
      {Boolean(arg.event.extendedProps.flagged) && (
        <AlertTriangle size={10} className="shrink-0 text-warning" />
      )}
      <span className="min-w-0 flex-1 truncate">{arg.event.title}</span>
      {timeLabel && <span className="shrink-0 text-[10px] text-muted">{timeLabel}</span>}
    </div>
  );
}

export function SprintCalendarTab({
  projectId,
  sprint,
  onOpenTask,
}: {
  projectId: string;
  sprint: ApiSprint | null;
  onOpenTask: (id: string) => void;
}) {
  const calRef = useRef<FullCalendar>(null);
  const [calView, setCalView] = useState<'month' | 'week'>('month');
  const [title, setTitle] = useState('');
  const { data } = useProjectTimeline(projectId, sprint?.id, sprint !== null);
  const updateDates = useUpdateProjectTaskDates(projectId);

  const tasks = useMemo(() => data?.tasks ?? [], [data]);
  const events = useMemo(
    () => (sprint ? sprintEvents(tasks, sprint) : []),
    [tasks, sprint],
  );
  const flaggedCount = useMemo(
    () => (sprint ? tasks.filter((t) => outsideSprintWindow(t, sprint)).length : 0),
    [tasks, sprint],
  );

  if (!sprint) {
    return (
      <div className="flex h-full items-center justify-center text-center text-sm text-faint">
        <div>
          <p>No sprint selected.</p>
          <p className="mt-1 text-xs">Create or select a sprint to see its calendar.</p>
        </div>
      </div>
    );
  }

  function onEventDrop(info: EventDropArg) {
    const task = tasks.find((t) => t.id === String(info.event.extendedProps.taskId));
    const newStart = info.event.start;
    const oldStart = info.oldEvent.start;
    if (!task || !newStart || !oldStart) {
      info.revert();
      return;
    }
    const deltaMs = newStart.getTime() - oldStart.getTime();
    const shift = (iso: string) => new Date(new Date(iso).getTime() + deltaMs).toISOString();
    updateDates.mutate(
      {
        taskId: task.id,
        patch: {
          ...(task.dueAt ? { dueAt: shift(task.dueAt) } : {}),
          ...(task.startAt ? { startAt: shift(task.startAt) } : {}),
        },
      },
      { onError: () => info.revert() },
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-2 flex shrink-0 items-center gap-3">
        <div className="flex gap-1">
          {(['month', 'week'] as const).map((v) => (
            <button
              key={v}
              onClick={() => {
                setCalView(v);
                calRef.current?.getApi().changeView(v === 'month' ? 'dayGridMonth' : 'timeGridWeek');
              }}
              className={`rounded px-2 py-1 text-xs capitalize ${
                calView === v ? 'bg-selected text-text' : 'text-muted hover:text-text'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
        <span className="text-sm font-semibold text-text">{title}</span>
        {flaggedCount > 0 && (
          <span className="flex items-center gap-1 rounded bg-warning/15 px-2 py-0.5 text-[11px] text-warning">
            <AlertTriangle size={11} />
            {flaggedCount} outside sprint window
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            aria-label="Previous"
            onClick={() => calRef.current?.getApi().prev()}
            className="rounded p-1 text-muted hover:bg-surface-hover hover:text-text"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            onClick={() => calRef.current?.getApi().today()}
            className="rounded px-2 py-1 text-sm text-text hover:bg-surface-hover"
          >
            Today
          </button>
          <button
            aria-label="Next"
            onClick={() => calRef.current?.getApi().next()}
            className="rounded p-1 text-muted hover:bg-surface-hover hover:text-text"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="ft-calendar min-h-0 flex-1">
        <FullCalendar
          ref={calRef}
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          initialDate={sprint.startDate ?? undefined}
          headerToolbar={false}
          height="100%"
          events={events}
          editable
          dayMaxEventRows={4}
          nowIndicator
          firstDay={1}
          eventContent={renderEvent}
          eventDidMount={(info) => {
            info.el.style.setProperty(
              '--ft-ev-color',
              String(info.event.extendedProps.color ?? 'var(--accent)'),
            );
          }}
          eventClick={(info) => onOpenTask(String(info.event.extendedProps.taskId))}
          eventDrop={onEventDrop}
          datesSet={(info) => setTitle(info.view.title)}
        />
      </div>
    </div>
  );
}
