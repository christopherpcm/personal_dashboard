/**
 * Create/edit habit dialog: name, emoji icon (small fixed set), frequency
 * picker (daily / N days per week / specific weekdays), optional quantity
 * goal. Styled on §10.2 tokens (surface card, accent OK button).
 */
import { useState } from 'react';
import type { Habit, HabitFrequency, HabitInput } from './types';

const EMOJI_SET = ['💪', '📖', '🧘', '🏃', '💧', '🌙', '🍎', '✍️', '⏰', '🧹', '💊', '🎯'];
const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

type FreqKind = HabitFrequency['type'];

export function HabitDialog({
  initial,
  onClose,
  onSave,
  saving,
}: {
  initial?: Habit;
  onClose: () => void;
  onSave: (input: HabitInput) => void;
  saving: boolean;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [icon, setIcon] = useState<string | null>(initial?.icon ?? null);
  const [kind, setKind] = useState<FreqKind>(initial?.frequency.type ?? 'daily');
  const [times, setTimes] = useState(
    initial?.frequency.type === 'timesPerWeek' ? initial.frequency.times : 3,
  );
  const [weekdays, setWeekdays] = useState<number[]>(
    initial?.frequency.type === 'weekdays' ? initial.frequency.weekdays : [1, 2, 3, 4, 5],
  );
  const [goalEnabled, setGoalEnabled] = useState((initial?.quantityGoal ?? null) !== null);
  const [goal, setGoal] = useState(initial?.quantityGoal ?? 8);

  const frequency: HabitFrequency =
    kind === 'daily'
      ? { type: 'daily' }
      : kind === 'timesPerWeek'
        ? { type: 'timesPerWeek', times }
        : { type: 'weekdays', weekdays };

  const valid =
    name.trim().length > 0 &&
    (kind !== 'weekdays' || weekdays.length > 0) &&
    (!goalEnabled || goal > 0);

  function toggleWeekday(d: number) {
    setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort()));
  }

  function submit() {
    if (!valid || saving) return;
    onSave({
      name: name.trim(),
      frequency,
      quantityGoal: goalEnabled ? goal : null,
      icon,
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={initial ? 'Edit habit' : 'New habit'}
        className="w-full max-w-[380px] rounded bg-surface p-4 shadow-popover"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-sm font-semibold text-text">
          {initial ? 'Edit Habit' : 'New Habit'}
        </h2>

        {/* icon */}
        <div className="mb-3 flex flex-wrap gap-1.5">
          {EMOJI_SET.map((e) => (
            <button
              key={e}
              onClick={() => setIcon(icon === e ? null : e)}
              className={`flex h-8 w-8 items-center justify-center rounded text-base ${
                icon === e ? 'bg-accent-soft ring-1 ring-accent' : 'hover:bg-surface-hover'
              }`}
              aria-label={`Icon ${e}`}
            >
              {e}
            </button>
          ))}
        </div>

        {/* name */}
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="Habit name"
          className="mb-3 h-9 w-full rounded border border-border bg-canvas px-2.5 text-sm text-text placeholder:text-faint focus:border-accent focus:outline-none"
        />

        {/* frequency */}
        <div className="mb-2 text-xs font-medium text-muted">Frequency</div>
        <div className="mb-2 flex gap-1">
          {(
            [
              ['daily', 'Daily'],
              ['timesPerWeek', 'Per week'],
              ['weekdays', 'Weekdays'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setKind(k)}
              className={`h-7 rounded px-2.5 text-xs ${
                kind === k
                  ? 'bg-accent-soft text-accent'
                  : 'text-muted hover:bg-surface-hover hover:text-text'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {kind === 'timesPerWeek' && (
          <div className="mb-3 flex items-center gap-2 text-sm text-text">
            <select
              value={times}
              onChange={(e) => setTimes(Number(e.target.value))}
              className="h-8 rounded border border-border bg-canvas px-1.5 text-sm text-text focus:outline-none"
              aria-label="Days per week"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <span className="text-muted">days per week</span>
          </div>
        )}
        {kind === 'weekdays' && (
          <div className="mb-3 flex gap-1.5">
            {WEEKDAY_LETTERS.map((letter, d) => (
              <button
                key={d}
                onClick={() => toggleWeekday(d)}
                aria-label={`Weekday ${d}`}
                className={`h-8 w-8 rounded-full text-xs font-medium ${
                  weekdays.includes(d)
                    ? 'bg-accent text-white'
                    : 'bg-canvas text-muted hover:bg-surface-hover'
                }`}
              >
                {letter}
              </button>
            ))}
          </div>
        )}

        {/* quantity goal */}
        <label className="mb-1 flex items-center gap-2 text-sm text-text">
          <input
            type="checkbox"
            checked={goalEnabled}
            onChange={(e) => setGoalEnabled(e.target.checked)}
            className="accent-[#6366F1]"
          />
          Quantity goal
        </label>
        {goalEnabled && (
          <div className="mb-1 flex items-center gap-2">
            <input
              type="number"
              min={1}
              value={goal}
              onChange={(e) => setGoal(Number(e.target.value))}
              className="h-8 w-20 rounded border border-border bg-canvas px-2 text-sm text-text focus:border-accent focus:outline-none"
              aria-label="Quantity goal"
            />
            <span className="text-xs text-muted">per day (e.g. glasses, pages, minutes)</span>
          </div>
        )}

        {/* footer */}
        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="h-8 rounded border border-border px-3 text-sm text-muted hover:text-text"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={!valid || saving}
            className="h-8 rounded bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
