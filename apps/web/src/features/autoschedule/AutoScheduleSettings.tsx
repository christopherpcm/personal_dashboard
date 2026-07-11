/**
 * Settings → "Auto-scheduling" section (Wave 3). Self-contained: renders its own
 * card so SettingsPage mounts it with a single line. Persists to users.prefs
 * server-side (PATCH /v1/me/prefs) so the master switch and working hours follow
 * the user across devices.
 */
import { CalendarClock } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { useAutoSchedulePrefs, useUpdateAutoSchedulePrefs } from './hooks';
import {
  AUTOSCHEDULE_MIN_BLOCKS,
  DEFAULT_AUTOSCHEDULE_PREFS,
  WEEKDAY_LABELS,
  type AutoScheduleMinBlock,
  type AutoSchedulePrefs,
} from './types';

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm text-text">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-faint">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

// Present days Mon-first; store JS weekday numbers (0 = Sun).
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function AutoScheduleSettings() {
  const { data } = useAutoSchedulePrefs();
  const update = useUpdateAutoSchedulePrefs();
  const [draft, setDraft] = useState<AutoSchedulePrefs>(DEFAULT_AUTOSCHEDULE_PREFS);

  // Hydrate the local draft whenever the server value arrives/changes.
  useEffect(() => {
    if (data) setDraft(data);
  }, [data]);

  const commit = (next: AutoSchedulePrefs) => {
    setDraft(next);
    update.mutate(next);
  };

  const toggleDay = (day: number) => {
    const has = draft.workingDays.includes(day);
    const workingDays = (has ? draft.workingDays.filter((d) => d !== day) : [...draft.workingDays, day]).sort(
      (a, b) => a - b,
    );
    commit({ ...draft, workingDays });
  };

  const enabled = draft.enabled;
  const windowInvalid = draft.workdayStart >= draft.workdayEnd;

  return (
    <section className="rounded-lg border border-border bg-surface">
      <h2 className="flex items-center gap-2 border-b border-border px-5 py-3 text-sm font-medium text-text">
        <span className="text-muted">
          <CalendarClock size={15} />
        </span>
        Auto-scheduling
      </h2>
      <div className="flex flex-col gap-4 px-5 py-4">
        <Row
          label="Enable auto-scheduling"
          hint="Packs your unscheduled, sized tasks into free calendar slots. Preview first — nothing moves without your OK."
        >
          <button
            role="switch"
            aria-checked={enabled}
            aria-label="Enable auto-scheduling"
            onClick={() => commit({ ...draft, enabled: !enabled })}
            className={`relative h-6 w-11 rounded-full transition-colors ${
              enabled ? 'bg-accent' : 'bg-surface-hover'
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                enabled ? 'left-[22px]' : 'left-0.5'
              }`}
            />
          </button>
        </Row>

        <Row label="Working hours" hint="Placements stay inside this local window.">
          <div className="flex items-center gap-2">
            <input
              type="time"
              aria-label="Workday start"
              value={draft.workdayStart}
              onChange={(e) => commit({ ...draft, workdayStart: e.target.value })}
              className="h-8 rounded border border-border bg-canvas px-2 text-xs text-text focus:border-accent focus:outline-none"
            />
            <span className="text-xs text-faint">to</span>
            <input
              type="time"
              aria-label="Workday end"
              value={draft.workdayEnd}
              onChange={(e) => commit({ ...draft, workdayEnd: e.target.value })}
              className="h-8 rounded border border-border bg-canvas px-2 text-xs text-text focus:border-accent focus:outline-none"
            />
          </div>
        </Row>
        {windowInvalid && (
          <p className="-mt-2 text-xs text-overdue">Start time must be before end time.</p>
        )}

        <Row label="Working days" hint="Days the scheduler may fill.">
          <div className="flex items-center gap-1" role="group" aria-label="Working days">
            {DAY_ORDER.map((day) => {
              const on = draft.workingDays.includes(day);
              const label = WEEKDAY_LABELS[day] ?? '';
              return (
                <button
                  key={day}
                  aria-pressed={on}
                  aria-label={label}
                  title={label}
                  onClick={() => toggleDay(day)}
                  className={`h-7 w-9 rounded text-[11px] transition-colors ${
                    on ? 'bg-accent text-white' : 'bg-surface-hover text-muted hover:bg-selected'
                  }`}
                >
                  {label.charAt(0)}
                </button>
              );
            })}
          </div>
        </Row>

        <Row label="Minimum block" hint="Smallest slot the scheduler uses; starts snap to this grid.">
          <div className="flex overflow-hidden rounded-md border border-border" role="radiogroup" aria-label="Minimum block">
            {AUTOSCHEDULE_MIN_BLOCKS.map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={draft.minBlockMinutes === m}
                onClick={() => commit({ ...draft, minBlockMinutes: m as AutoScheduleMinBlock })}
                className={`px-3 py-1.5 text-xs transition-colors ${
                  draft.minBlockMinutes === m ? 'bg-accent text-white' : 'text-muted hover:bg-surface-hover'
                }`}
              >
                {m}m
              </button>
            ))}
          </div>
        </Row>
      </div>
    </section>
  );
}
