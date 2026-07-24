/**
 * /habits — habit tracker page (plan.md §6.6, §10 layout/tokens).
 * Left panel: habit list (40px rows) with today's check-in controls
 * (quantity stepper when a goal is set). Right panel: per-habit detail —
 * current/best streak, monthly rate, total check-ins, yearly heatmap,
 * edit / archive / restore / delete.
 */
import { ArrowLeft, Check, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';

import { ResponsiveShell } from '../../components/layout/ResponsiveShell';
import { useBreakpoint } from '../../lib/useBreakpoint';
import {
  localToday,
  useCheckin,
  useCreateHabit,
  useDeleteHabit,
  useHabitEvents,
  useHabitLogs,
  useHabits,
  useHabitStats,
  useSetHabitArchived,
  useUpdateHabit,
} from './api';
import { HabitDialog } from './HabitDialog';
import { HabitHeatmap } from './HabitHeatmap';
import { frequencyLabel, logCounts, type Habit, type HabitLog } from './types';

// ---------------------------------------------------------------------------
// Check-in controls
// ---------------------------------------------------------------------------

function CheckinControl({ habit, log, today }: { habit: Habit; log?: HabitLog; today: string }) {
  const checkin = useCheckin();
  const value = log?.value ?? 0;
  const done = logCounts(value, habit.quantityGoal);

  const set = (v: number) =>
    checkin.mutate({ habitId: habit.id, date: today, value: Math.max(0, v) });

  if (habit.quantityGoal !== null) {
    return (
      <span
        className="flex shrink-0 items-center gap-1"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          aria-label={`Decrease ${habit.name}`}
          onClick={() => set(value - 1)}
          disabled={checkin.isPending || value <= 0}
          className="flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-surface-hover hover:text-text disabled:opacity-30"
        >
          <Minus size={13} />
        </button>
        <span className={`w-12 text-center text-xs ${done ? 'text-accent' : 'text-muted'}`}>
          {value}/{habit.quantityGoal}
        </span>
        <button
          aria-label={`Increase ${habit.name}`}
          onClick={() => set(value + 1)}
          disabled={checkin.isPending}
          className="flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-surface-hover hover:text-text"
        >
          <Plus size={13} />
        </button>
      </span>
    );
  }

  return (
    <button
      aria-label={done ? `Un-check ${habit.name}` : `Check in ${habit.name}`}
      onClick={(e) => {
        e.stopPropagation();
        set(done ? 0 : 1);
      }}
      disabled={checkin.isPending}
      className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors ${
        done ? 'border-accent bg-accent' : 'border-[#4A4A4A] hover:border-accent'
      }`}
    >
      {done && <Check size={13} strokeWidth={3} className="text-white" />}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Detail panel
// ---------------------------------------------------------------------------

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded bg-surface px-4 py-3">
      <div className="text-lg font-semibold text-text">{value}</div>
      <div className="text-xs text-muted">
        {label}
        {hint ? <span className="text-faint"> · {hint}</span> : null}
      </div>
    </div>
  );
}

function HabitDetail({ habit, today }: { habit: Habit; today: string }) {
  const { data: stats } = useHabitStats(habit.id, today);
  const setArchived = useSetHabitArchived();
  const deleteHabit = useDeleteHabit();
  const updateHabit = useUpdateHabit();
  const [editing, setEditing] = useState(false);

  const unit = stats?.streakUnit === 'weeks' ? 'weeks' : 'days';

  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-5">
      <div className="flex items-center gap-3">
        <span className="text-2xl">{habit.icon ?? '✅'}</span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold text-text">{habit.name}</h2>
          <p className="text-xs text-muted">
            {frequencyLabel(habit.frequency)}
            {habit.quantityGoal ? ` · goal ${habit.quantityGoal}/day` : ''}
            {habit.archivedAt ? ' · archived' : ''}
          </p>
        </div>
        {!habit.archivedAt && (
          <button
            aria-label="Edit habit"
            onClick={() => setEditing(true)}
            className="text-muted hover:text-text"
          >
            <Pencil size={16} />
          </button>
        )}
        <button
          onClick={() =>
            setArchived.mutate({ id: habit.id, archived: habit.archivedAt === null })
          }
          className="h-7 rounded border border-border px-2.5 text-xs text-muted hover:text-text"
        >
          {habit.archivedAt ? 'Restore' : 'Archive'}
        </button>
        <button
          aria-label="Delete habit"
          onClick={() => {
            if (window.confirm(`Delete "${habit.name}" and all its check-ins?`)) {
              deleteHabit.mutate(habit.id);
            }
          }}
          className="text-muted hover:text-danger"
        >
          <Trash2 size={16} />
        </button>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <StatCard
          label="Current streak"
          value={stats ? `${stats.currentStreak}` : '—'}
          hint={unit}
        />
        <StatCard label="Best streak" value={stats ? `${stats.bestStreak}` : '—'} hint={unit} />
        <StatCard
          label="This month"
          value={stats ? `${Math.round(stats.monthlyRate * 100)}%` : '—'}
        />
        <StatCard label="Total check-ins" value={stats ? `${stats.totalCheckins}` : '—'} />
      </div>

      <h3 className="mb-2 mt-6 text-xs font-medium text-muted">Last 12 months</h3>
      {stats ? (
        <HabitHeatmap heatmap={stats.heatmap} goal={habit.quantityGoal} endDate={today} />
      ) : (
        <p className="text-sm text-faint">Loading…</p>
      )}

      {editing && (
        <HabitDialog
          initial={habit}
          saving={updateHabit.isPending}
          onClose={() => setEditing(false)}
          onSave={(input) =>
            updateHabit.mutate(
              { id: habit.id, patch: input },
              { onSuccess: () => setEditing(false) },
            )
          }
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// List row
// ---------------------------------------------------------------------------

function HabitRow({
  habit,
  selected,
  onSelect,
  log,
  today,
}: {
  habit: Habit;
  selected: boolean;
  onSelect: (id: string) => void;
  log?: HabitLog;
  today: string;
}) {
  return (
    <div
      onClick={() => onSelect(habit.id)}
      className={`group flex h-10 cursor-pointer items-center gap-2.5 rounded px-2.5 ${
        selected ? 'bg-selected' : 'hover:bg-surface-hover'
      }`}
    >
      <span className="w-6 shrink-0 text-center text-base">{habit.icon ?? '✅'}</span>
      <span
        className={`min-w-0 flex-1 truncate text-[14px] ${
          habit.archivedAt ? 'text-faint' : 'text-text'
        }`}
      >
        {habit.name}
      </span>
      {habit.archivedAt === null && <CheckinControl habit={habit} log={log} today={today} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function HabitsPage() {
  useHabitEvents();

  const today = localToday();
  const { data: habits, isLoading } = useHabits(true); // include archived
  const { data: todayLogs } = useHabitLogs(today, today);
  const createHabit = useCreateHabit();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const { isPhone } = useBreakpoint();

  const all = useMemo(() => habits ?? [], [habits]);
  const active = all.filter((h) => h.archivedAt === null);
  const archived = all.filter((h) => h.archivedAt !== null);
  const logByHabit = new Map((todayLogs ?? []).map((l) => [l.habitId, l]));
  const selected = all.find((h) => h.id === selectedId) ?? null;

  const row = (h: Habit) => (
    <HabitRow
      key={h.id}
      habit={h}
      selected={selectedId === h.id}
      onSelect={setSelectedId}
      log={logByHabit.get(h.id)}
      today={today}
    />
  );

  // Phone shows ONE pane at a time (the Kanban treatment): the habit list
  // full-width, or — once a habit is selected — its detail full-width with a
  // back control. Tablet/desktop keep the historical two-pane layout.
  const showList = !isPhone || !selected;
  const showDetail = !isPhone || !!selected;

  return (
    <ResponsiveShell sidebar={null} detail={null}>
      {/* habit list panel */}
      {showList && (
        <aside
          className={
            isPhone
              ? 'flex h-full w-full min-w-0 flex-col bg-sidebar'
              : 'flex h-full w-[300px] shrink-0 flex-col bg-sidebar'
          }
        >
          <div className="flex h-14 shrink-0 items-center gap-2 px-4">
            <h1 className="flex-1 text-base font-semibold text-text">Habits</h1>
            <button
              aria-label="New habit"
              onClick={() => setCreating(true)}
              className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-surface-hover hover:text-text"
            >
              <Plus size={17} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {isLoading && <p className="px-2.5 text-sm text-faint">Loading…</p>}
            {!isLoading && active.length === 0 && (
              <div className="mx-1 rounded bg-surface px-3 py-3 text-xs leading-relaxed text-faint">
                Build a routine: add your first habit with the + button.
              </div>
            )}
            {active.map((h) => row(h))}

            {archived.length > 0 && (
              <>
                <button
                  onClick={() => setShowArchived((s) => !s)}
                  className="mt-4 flex h-7 items-center px-2.5 text-xs font-medium text-muted hover:text-text"
                >
                  {showArchived ? '▾' : '▸'}&nbsp;Archived ({archived.length})
                </button>
                {showArchived && archived.map((h) => row(h))}
              </>
            )}
          </div>
        </aside>
      )}

      {/* detail */}
      {showDetail && (
        <main className="min-w-0 flex-1 overflow-y-auto bg-canvas">
          {isPhone && selected && (
            <div className="sticky top-0 z-10 flex h-12 shrink-0 items-center border-b border-border bg-canvas px-2">
              <button
                onClick={() => setSelectedId(null)}
                aria-label="Back to habits"
                className="flex items-center gap-1.5 rounded px-2 py-1.5 text-sm text-muted hover:bg-surface-hover hover:text-text"
              >
                <ArrowLeft size={18} className="shrink-0" />
                Back
              </button>
            </div>
          )}
          {selected ? (
            <HabitDetail habit={selected} today={today} />
          ) : (
            <div className="flex h-full items-center justify-center">
              <p className="text-sm text-faint">
                {active.length > 0
                  ? 'Select a habit to see streaks and the yearly heatmap'
                  : 'No habits yet'}
              </p>
            </div>
          )}
        </main>
      )}

      {creating && (
        <HabitDialog
          saving={createHabit.isPending}
          onClose={() => setCreating(false)}
          onSave={(input) =>
            createHabit.mutate(input, {
              onSuccess: (res) => {
                setCreating(false);
                setSelectedId(res.habit.id);
              },
            })
          }
        />
      )}
    </ResponsiveShell>
  );
}
