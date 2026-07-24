/**
 * Personal Calendar view (plan.md §6.3 / §10.3): FullCalendar month/week/day/
 * agenda. Tasks with due dates render as left-border-accented bars (3px solid
 * list color, translucent fill, right-aligned time label). Dragging a bar to
 * another day PATCHes the due date; dragging a task out of the "Unscheduled"
 * side tray onto a date schedules it. Today = solid blue circle (§10.3).
 */
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import listPlugin from '@fullcalendar/list';
import interactionPlugin, { Draggable } from '@fullcalendar/interaction';
import type { EventContentArg, EventDropArg, EventInput } from '@fullcalendar/core';
import type { DropArg } from '@fullcalendar/interaction';
import { ChevronDown, ChevronLeft, ChevronRight, GripVertical, Inbox, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';

import { AutoScheduleButton } from '../autoschedule/AutoScheduleButton';
import { Sheet } from '../../components/ui/Sheet';
import { useTasks, useTasksInRange, useUpdateTask } from '../../data/hooks';
import type { List, Task } from '../../data/types';
import { currentTier, useBreakpoint } from '../../lib/useBreakpoint';
import { useBusyOverlay } from '../calendarSync/useBusyOverlay';
import { isDone, taskColor } from './taskViewHelpers';
import './calendar.css';
import '../calendarSync/busyOverlay.css';

type CalView = 'month' | 'week' | 'day' | 'agenda';

const VIEW_MAP: Record<CalView, string> = {
  month: 'dayGridMonth',
  week: 'timeGridWeek',
  day: 'timeGridDay',
  agenda: 'listWeek',
};
const VIEW_LABEL: Record<CalView, string> = {
  month: 'Month',
  week: 'Week',
  day: 'Day',
  agenda: 'Agenda',
};

function eventsFromTasks(tasks: Task[], lists: List[]): EventInput[] {
  const events: EventInput[] = [];
  // Parent-title lookup for subtask events (built once from the loaded set).
  const titleById = new Map(tasks.map((t) => [t.id, t.title] as const));
  const renderedTaskIds = new Set<string>();
  for (const t of tasks) {
    const done = isDone(t);
    // Auto-scheduled placements render at their start_at (the packed block),
    // ending at start + duration (falling back to the due date). Everything
    // else renders at its due date as before.
    const auto = Boolean(t.autoScheduled && t.startAt);
    let start: string | undefined;
    let end: string | undefined;
    if (auto && t.startAt) {
      start = t.startAt;
      if (t.durationMinutes) {
        end = new Date(new Date(t.startAt).getTime() + t.durationMinutes * 60_000).toISOString();
      } else if (t.dueAt && new Date(t.dueAt).getTime() > new Date(t.startAt).getTime()) {
        end = t.dueAt;
      }
    } else if (t.dueAt) {
      start = t.dueAt;
    }
    if (!start) continue;
    renderedTaskIds.add(t.id);

    const classNames: string[] = [];
    if (done) classNames.push('ft-event-done');
    if (auto) classNames.push('ft-event-auto');

    // Subtask breadcrumb: only when a parent title is actually loaded.
    const parentTitle =
      t.parentTaskId != null ? titleById.get(t.parentTaskId) : undefined;

    events.push({
      // Recurring tasks appear once per occurrence — key by task+occurrence.
      id: t.occurrenceDate ? `${t.id}:${t.occurrenceDate}` : t.id,
      title: t.title,
      start,
      end,
      allDay: auto ? false : t.isAllDay,
      // Single-occurrence rescheduling isn't a thing yet — only drag the
      // task itself (non-recurring entries).
      editable: !t.occurrenceDate && !done,
      classNames,
      extendedProps: {
        taskId: t.id,
        color: taskColor(t, lists),
        done,
        isAllDay: t.isAllDay,
        auto,
        parentTaskId: t.parentTaskId ?? null,
        parentTitle,
      },
    } satisfies EventInput);
  }
  // Show the "↳ parent" tag only when the parent isn't itself on the calendar
  // in this range (otherwise the relationship is already visible).
  for (const ev of events) {
    const props = ev.extendedProps as { parentTaskId?: string | null; parentTitle?: string };
    if (props.parentTaskId && renderedTaskIds.has(props.parentTaskId)) {
      props.parentTitle = undefined;
    }
  }
  return events;
}

function renderEvent(arg: EventContentArg) {
  const timeLabel =
    !arg.event.allDay && arg.event.start ? format(arg.event.start, 'h:mm a') : '';
  const auto = Boolean(arg.event.extendedProps.auto);
  const parentTitle = arg.event.extendedProps.parentTitle as string | undefined;
  return (
    <div className="flex min-w-0 items-center gap-1">
      {auto ? (
        <Wand2 size={10} className="shrink-0 text-accent" aria-label="Auto-scheduled" />
      ) : (
        <span
          className="h-[9px] w-[9px] shrink-0 rounded-full border"
          style={{ borderColor: String(arg.event.extendedProps.color) }}
        />
      )}
      <span className="min-w-0 flex-1 truncate">
        {parentTitle && <span className="text-muted">↳ {parentTitle} </span>}
        {arg.event.title}
      </span>
      {timeLabel && <span className="shrink-0 text-[10px] text-muted">{timeLabel}</span>}
    </div>
  );
}

/**
 * Tray of open tasks without a due date; drag one onto the grid. Rendered as the
 * right-hand side column on desktop and inside a bottom `Sheet` on phone/tablet
 * (plan Phase 4, Task 4.2) — touch DnD onto the grid isn't expected there.
 */
function UnscheduledTray({ tasks, variant = 'aside' }: { tasks: Task[]; variant?: 'aside' | 'sheet' }) {
  const trayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!trayRef.current) return;
    const draggable = new Draggable(trayRef.current, {
      itemSelector: '[data-task-id]',
      // create:false → FullCalendar fires `drop` only (no phantom event).
      eventData: () => ({ create: false }),
    });
    return () => draggable.destroy();
  }, []);

  return (
    <aside
      className={
        variant === 'sheet'
          ? 'flex max-h-[75dvh] flex-col p-4'
          : 'flex w-56 shrink-0 flex-col border-l border-border pl-3'
      }
    >
      <div className="mb-2 text-xs font-semibold text-muted">Unscheduled</div>
      <div ref={trayRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
        {tasks.map((t) => (
          <div
            key={t.id}
            data-task-id={t.id}
            className="flex cursor-grab items-center gap-1.5 rounded border border-border bg-surface px-2 py-1.5 text-[13px] text-text hover:border-[#3d3d3d] active:cursor-grabbing"
          >
            <GripVertical size={12} className="shrink-0 text-faint" />
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
          </div>
        ))}
        {tasks.length === 0 && (
          <p className="px-1 text-xs text-faint">Every open task is scheduled.</p>
        )}
      </div>
      {variant === 'aside' && (
        <p className="mt-2 shrink-0 text-[11px] leading-snug text-faint">
          Drag a task onto the calendar to schedule it.
        </p>
      )}
    </aside>
  );
}

export function CalendarView({
  lists,
  onOpenTask,
}: {
  lists: List[];
  onOpenTask: (id: string) => void;
}) {
  const calRef = useRef<FullCalendar>(null);
  const update = useUpdateTask();

  // Phone opens on the agenda (list) view — a month grid is unreadable at 375px.
  // The view switcher stays, so month/week/day remain one tap away.
  const { isDesktop } = useBreakpoint();
  const [calView, setCalView] = useState<CalView>(() =>
    currentTier() === 'phone' ? 'agenda' : 'month',
  );
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);

  const { data: rangeTasks } = useTasksInRange(
    range?.from ?? '',
    range?.to ?? '',
    range !== null,
  );
  // Unscheduled tray: open tasks without a due date across everything visible.
  const { data: everyTask } = useTasks(useMemo(() => ({ kind: 'all' as const }), []));
  const unscheduled = useMemo(
    () => (everyTask ?? []).filter((t) => !t.dueAt && !isDone(t)),
    [everyTask],
  );

  // Busy-time overlay from connected external calendars (empty when none).
  const busy = useBusyOverlay(range);

  const events = useMemo(
    () => {
      const taskEvents = eventsFromTasks(rangeTasks ?? [], lists);
      return busy.show ? [...taskEvents, ...busy.events] : taskEvents;
    },
    [rangeTasks, lists, busy.show, busy.events],
  );

  function changeView(v: CalView) {
    setCalView(v);
    setViewMenuOpen(false);
    calRef.current?.getApi().changeView(VIEW_MAP[v]);
  }

  function onEventDrop(info: EventDropArg) {
    const taskId = String(info.event.extendedProps.taskId);
    const start = info.event.start;
    if (!start) {
      info.revert();
      return;
    }
    update.mutate(
      { id: taskId, patch: { dueAt: start.toISOString(), isAllDay: info.event.allDay } },
      { onError: () => info.revert() },
    );
  }

  function onExternalDrop(info: DropArg) {
    const taskId = info.draggedEl.getAttribute('data-task-id');
    if (!taskId) return;
    // All-day cell drop → all-day task; timegrid slot drop keeps the time.
    update.mutate({
      id: taskId,
      patch: { dueAt: info.date.toISOString(), isAllDay: info.allDay },
    });
  }

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* toolbar: view dropdown + title + nav (§10.3 top-right controls) */}
        <div className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 lg:flex-nowrap">
          <div className="relative">
            <button
              onClick={() => setViewMenuOpen((o) => !o)}
              className="flex items-center gap-1 rounded border border-border px-2.5 py-1 text-sm text-text hover:bg-surface-hover"
            >
              {VIEW_LABEL[calView]}
              <ChevronDown size={13} className="text-muted" />
            </button>
            {viewMenuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setViewMenuOpen(false)} />
                <div className="absolute left-0 z-20 mt-1 w-32 rounded-md border border-border bg-surface py-1 shadow-popover">
                  {(Object.keys(VIEW_LABEL) as CalView[]).map((v) => (
                    <button
                      key={v}
                      onClick={() => changeView(v)}
                      className={`block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-hover ${
                        calView === v ? 'text-accent' : 'text-text'
                      }`}
                    >
                      {VIEW_LABEL[v]}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <span className="text-sm font-semibold text-text">{title}</span>
          {busy.count > 0 && (
            <button
              onClick={() => busy.setShow(!busy.show)}
              aria-pressed={busy.show}
              title="Toggle busy times from your connected calendars"
              className={`flex items-center gap-1.5 rounded border border-border px-2 py-1 text-xs transition-colors hover:bg-surface-hover ${
                busy.show ? 'text-text' : 'text-muted'
              }`}
            >
              <span className="ft-busy-swatch h-3 w-3 rounded-sm" />
              Busy
            </button>
          )}
          <div className="ml-auto flex items-center gap-1">
            {!isDesktop && (
              <button
                onClick={() => setTrayOpen(true)}
                aria-label="Unscheduled tasks"
                title="Unscheduled tasks"
                className="flex items-center gap-1.5 rounded border border-border px-2 py-1 text-xs text-muted transition-colors hover:bg-surface-hover hover:text-text"
              >
                <Inbox size={13} />
                {unscheduled.length}
              </button>
            )}
            <AutoScheduleButton />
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
            plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
            initialView={VIEW_MAP[calView]}
            headerToolbar={false}
            height="100%"
            events={events}
            editable
            droppable
            dayMaxEventRows={4}
            nowIndicator
            firstDay={1}
            eventContent={renderEvent}
            eventDidMount={(info) => {
              // Busy background events carry no task color and stay hatched.
              if (info.event.extendedProps.busy) return;
              info.el.style.setProperty(
                '--ft-ev-color',
                String(info.event.extendedProps.color ?? 'var(--accent)'),
              );
            }}
            eventClick={(info) => onOpenTask(String(info.event.extendedProps.taskId))}
            eventDrop={onEventDrop}
            drop={onExternalDrop}
            datesSet={(info) => {
              setTitle(info.view.title);
              setRange({
                from: info.start.toISOString(),
                to: new Date(info.end.getTime() - 1).toISOString(),
              });
            }}
          />
        </div>
      </div>

      {isDesktop ? (
        <UnscheduledTray tasks={unscheduled} />
      ) : (
        <Sheet open={trayOpen} onClose={() => setTrayOpen(false)} label="Unscheduled tasks">
          <UnscheduledTray tasks={unscheduled} variant="sheet" />
        </Sheet>
      )}
    </div>
  );
}
