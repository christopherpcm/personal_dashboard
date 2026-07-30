/**
 * Date-picker popover — replicates plan.md §10.4 exactly:
 * tabs Date | Duration; quick-row (today ☀ / tomorrow / +7 days / evening 🌙);
 * month grid with a blue selected day; expandable Time › / Reminder › /
 * Repeat › rows (Reminder is a disabled stub — the notifications wave owns
 * reminders UI); footer Clear (outline) + OK (blue).
 */
import {
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
  CalendarArrowUp,
  Sunrise,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  addMonths,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { allDayInstant } from '../../lib/dates';

export interface DatePickerValue {
  dueAt?: string;
  startAt?: string;
  isAllDay: boolean;
  recurrenceRrule?: string;
}

export interface DatePickerPatch {
  dueAt: string | null;
  startAt?: string | null;
  isAllDay: boolean;
  recurrenceRrule?: string | null;
}

const REPEAT_PRESETS: { value: string; label: string }[] = [
  { value: '', label: 'None' },
  { value: 'FREQ=DAILY', label: 'Daily' },
  { value: 'FREQ=WEEKLY', label: 'Weekly' },
  { value: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', label: 'Weekdays' },
  { value: 'FREQ=MONTHLY', label: 'Monthly' },
  { value: 'FREQ=YEARLY', label: 'Yearly' },
];

function composeIso(day: Date, time: string): { iso: string; isAllDay: boolean } {
  const d = new Date(day);
  if (time) {
    const [h, m] = time.split(':').map(Number) as [number, number];
    d.setHours(h, m, 0, 0);
    return { iso: d.toISOString(), isAllDay: false };
  }
  // All-day carries no clock reading, so anchor at noon UTC rather than the
  // picker's local midnight — otherwise "due Fri" renders as Thu for a
  // colleague in a western timezone. See allDayInstant.
  return { iso: allDayInstant(d).toISOString(), isAllDay: true };
}

function MonthGrid({
  month,
  selected,
  rangeStart,
  onPick,
}: {
  month: Date;
  selected: Date | null;
  /** Duration mode: highlight the chosen start while picking the end. */
  rangeStart?: Date | null;
  onPick: (day: Date) => void;
}) {
  const weeks = useMemo(() => {
    const start = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
    const days: Date[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
    const rows: Date[][] = [];
    for (let i = 0; i < days.length; i += 7) rows.push(days.slice(i, i + 7));
    return rows;
  }, [month]);

  const today = new Date();

  return (
    <div>
      <div className="grid grid-cols-7 text-center text-[10px] uppercase text-faint">
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => (
          <span key={d} className="py-1">
            {d}
          </span>
        ))}
      </div>
      {weeks.map((week, wi) => (
        <div key={wi} className="grid grid-cols-7">
          {week.map((day) => {
            const inMonth = isSameMonth(day, month);
            const isSelected = selected !== null && isSameDay(day, selected);
            const isRangeStart = rangeStart != null && isSameDay(day, rangeStart);
            const isToday = isSameDay(day, today);
            const inRange =
              rangeStart != null && selected != null && day > rangeStart && day < selected;
            return (
              <button
                key={day.toISOString()}
                onClick={() => onPick(day)}
                className={`mx-auto my-0.5 flex h-7 w-7 items-center justify-center rounded-full text-xs transition-colors ${
                  isSelected || isRangeStart
                    ? 'bg-accent font-semibold text-white'
                    : inRange
                      ? 'bg-accent-soft text-text'
                      : isToday
                        ? 'text-accent'
                        : inMonth
                          ? 'text-text hover:bg-surface-hover'
                          : 'text-faint hover:bg-surface-hover'
                }`}
              >
                {format(day, 'd')}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function ExpandableRow({
  label,
  valueLabel,
  disabled,
  open,
  onToggle,
  children,
}: {
  label: string;
  valueLabel?: string;
  disabled?: boolean;
  open?: boolean;
  onToggle?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="border-t border-border">
      <button
        onClick={onToggle}
        disabled={disabled}
        className={`flex w-full items-center px-3 py-2 text-sm ${
          disabled ? 'cursor-not-allowed text-faint' : 'text-text hover:bg-surface-hover'
        }`}
      >
        <span className="flex-1 text-left">{label}</span>
        {valueLabel && <span className="mr-1.5 text-xs text-muted">{valueLabel}</span>}
        <span className="text-muted">›</span>
      </button>
      {open && !disabled && <div className="px-3 pb-2.5">{children}</div>}
    </div>
  );
}

export function DatePickerPopover({
  value,
  onApply,
  onClose,
  align = 'left',
}: {
  value: DatePickerValue;
  onApply: (patch: DatePickerPatch) => void;
  onClose: () => void;
  align?: 'left' | 'right';
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const initialDue = value.dueAt ? new Date(value.dueAt) : null;
  const [tab, setTab] = useState<'date' | 'duration'>(value.startAt ? 'duration' : 'date');
  const [month, setMonth] = useState<Date>(initialDue ?? new Date());
  const [due, setDue] = useState<Date | null>(initialDue);
  const [start, setStart] = useState<Date | null>(value.startAt ? new Date(value.startAt) : null);
  const [time, setTime] = useState<string>(
    value.dueAt && !value.isAllDay ? format(new Date(value.dueAt), 'HH:mm') : '',
  );
  const [rrule, setRrule] = useState<string>(value.recurrenceRrule ?? '');
  const [openRow, setOpenRow] = useState<'time' | 'repeat' | null>(null);
  /** Duration mode: next grid click sets start, then due. */
  const [pickingStart, setPickingStart] = useState(false);

  const quickPick = (day: Date, presetTime?: string) => {
    setDue(day);
    setMonth(day);
    if (presetTime !== undefined) setTime(presetTime);
  };

  function pickDay(day: Date) {
    if (tab === 'duration') {
      if (pickingStart || start === null) {
        setStart(day);
        setPickingStart(false);
        if (due && day > due) setDue(null);
      } else if (due === null) {
        if (day < (start as Date)) {
          setStart(day);
        } else {
          setDue(day);
        }
      } else {
        // restart the range from this day
        setStart(day);
        setDue(null);
      }
    } else {
      setDue(day);
    }
  }

  function apply() {
    if (!due && !start) {
      onApply({ dueAt: null, startAt: null, isAllDay: false, recurrenceRrule: rrule || null });
      onClose();
      return;
    }
    const end = due ?? start;
    if (!end) return;
    const composed = composeIso(end, time);
    const patch: DatePickerPatch = {
      dueAt: composed.iso,
      isAllDay: composed.isAllDay,
      recurrenceRrule: rrule || null,
    };
    if (tab === 'duration' && start) {
      patch.startAt = composeIso(start, '').iso;
    } else if (value.startAt && tab === 'date') {
      // Date tab leaves an existing start date alone.
    }
    onApply(patch);
    onClose();
  }

  function clear() {
    onApply({ dueAt: null, startAt: null, isAllDay: false, recurrenceRrule: null });
    onClose();
  }

  const today = new Date();
  const quickButtons = [
    { label: 'Today', icon: <Sun size={15} />, run: () => quickPick(today) },
    { label: 'Tomorrow', icon: <Sunrise size={15} />, run: () => quickPick(addDays(today, 1)) },
    {
      label: '+7 days',
      icon: <CalendarArrowUp size={15} />,
      run: () => quickPick(addDays(today, 7)),
    },
    {
      label: 'Evening',
      icon: <Moon size={15} />,
      run: () => quickPick(due ?? today, '18:00'),
    },
  ];

  const repeatLabel = REPEAT_PRESETS.find((r) => r.value === rrule)?.label ?? 'Custom';

  return (
    <div
      ref={ref}
      className={`absolute top-full z-40 mt-1.5 w-[276px] rounded-lg border border-border bg-surface shadow-popover ${
        align === 'right' ? 'right-0' : 'left-0'
      }`}
    >
      {/*
        Tabs. The second one used to read "Duration", which is actively
        misleading: `durationMinutes` is a DIFFERENT field (how long the work
        takes, used by auto-scheduling). Start dates lived behind that label and
        were therefore undiscoverable — you had to already know to click it.
        "Date range" says what it does.
      */}
      <div className="flex gap-1 px-3 pt-2.5">
        {([
          ['date', 'Due date'],
          ['duration', 'Date range'],
        ] as const).map(([t, label]) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            title={t === 'duration' ? 'Give the task a start date as well as a due date' : undefined}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              tab === t ? 'bg-selected text-text' : 'text-muted hover:text-text'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* quick-row */}
      <div className="flex items-center justify-between px-3 py-2">
        {quickButtons.map((q) => (
          <button
            key={q.label}
            title={q.label}
            aria-label={q.label}
            onClick={q.run}
            className="flex h-8 w-8 items-center justify-center rounded text-muted hover:bg-surface-hover hover:text-accent"
          >
            {q.icon}
          </button>
        ))}
      </div>

      {/* Discoverability: an explicit door into the range mode from the due-date
          tab. Without this you can only find start dates by trying the tabs. */}
      {tab === 'date' && !start && (
        <div className="px-3 pb-1">
          <button
            onClick={() => {
              setTab('duration');
              setPickingStart(true);
            }}
            className="text-xs text-muted underline decoration-dotted hover:text-accent"
          >
            + Add a start date
          </button>
        </div>
      )}

      {/* duration hint / range chips */}
      {tab === 'duration' && (
        <div className="flex items-center gap-1.5 px-3 pb-1 text-xs">
          <button
            onClick={() => setPickingStart(true)}
            className={`rounded border px-2 py-0.5 ${
              pickingStart ? 'border-accent text-accent' : 'border-border text-muted'
            }`}
          >
            {start ? format(start, 'd MMM') : 'Start'}
          </button>
          <span className="text-faint">→</span>
          <span className={`rounded border border-border px-2 py-0.5 ${due ? 'text-text' : 'text-muted'}`}>
            {due ? format(due, 'd MMM') : 'Due'}
          </span>
        </div>
      )}

      {/* month header + grid */}
      <div className="px-3">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-sm font-medium text-text">{format(month, 'MMMM yyyy')}</span>
          <span className="flex items-center gap-1">
            <button
              aria-label="Previous month"
              onClick={() => setMonth((m) => addMonths(m, -1))}
              className="rounded p-1 text-muted hover:bg-surface-hover hover:text-text"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              aria-label="Next month"
              onClick={() => setMonth((m) => addMonths(m, 1))}
              className="rounded p-1 text-muted hover:bg-surface-hover hover:text-text"
            >
              <ChevronRight size={14} />
            </button>
          </span>
        </div>
        <MonthGrid
          month={month}
          selected={due}
          rangeStart={tab === 'duration' ? start : undefined}
          onPick={pickDay}
        />
      </div>

      {/* expandable rows */}
      <div className="mt-2">
        <ExpandableRow
          label="Time"
          valueLabel={time || 'All day'}
          open={openRow === 'time'}
          onToggle={() => setOpenRow((r) => (r === 'time' ? null : 'time'))}
        >
          <div className="flex items-center gap-2">
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              aria-label="Due time"
              className="h-7 rounded border border-border bg-canvas px-1.5 text-xs text-text [color-scheme:dark] focus:border-accent focus:outline-none"
            />
            {time && (
              <button onClick={() => setTime('')} className="text-xs text-muted hover:text-text">
                All day
              </button>
            )}
          </div>
        </ExpandableRow>
        <ExpandableRow label="Reminder" valueLabel="None" disabled />
        <ExpandableRow
          label="Repeat"
          valueLabel={rrule ? repeatLabel : 'None'}
          open={openRow === 'repeat'}
          onToggle={() => setOpenRow((r) => (r === 'repeat' ? null : 'repeat'))}
        >
          <div className="flex flex-wrap gap-1.5">
            {REPEAT_PRESETS.map((r) => (
              <button
                key={r.value || 'none'}
                onClick={() => setRrule(r.value)}
                className={`rounded-full px-2.5 py-0.5 text-xs ${
                  rrule === r.value
                    ? 'bg-accent-soft text-accent'
                    : 'bg-surface-hover text-muted hover:text-text'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </ExpandableRow>
      </div>

      {/* footer Clear + OK */}
      <div className="flex items-center gap-2 border-t border-border p-2.5">
        <button
          onClick={clear}
          className="flex-1 rounded border border-border py-1.5 text-sm text-text hover:bg-surface-hover"
        >
          Clear
        </button>
        <button
          onClick={apply}
          className="flex-1 rounded bg-accent py-1.5 text-sm font-medium text-white hover:bg-accent-hover"
        >
          OK
        </button>
      </div>
    </div>
  );
}
