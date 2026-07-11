/**
 * Auto-schedule preview dialog (Wave 3). Opens from the wand button; shows the
 * proposed placements (grouped by day) and the tasks it couldn't place with an
 * inline "set duration" quick-fix. Nothing is written until Apply — which echoes
 * the previewed proposalHash so a stale apply is rejected. The footer's "Clear
 * auto-scheduled" is the undo path.
 */
import { format } from 'date-fns';
import { AlertTriangle, Loader2, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { useUpdateTask } from '../../data/hooks';
import {
  useApplySchedule,
  useClearSchedule,
  usePreviewSchedule,
} from './hooks';
import type { ScheduleProposalResult, SchedulePlacement } from './types';

const HORIZONS = [7, 14, 30] as const;

function groupByDay(placements: SchedulePlacement[]): [string, SchedulePlacement[]][] {
  const groups = new Map<string, SchedulePlacement[]>();
  for (const p of placements) {
    const key = format(new Date(p.start), 'EEE, MMM d');
    const arr = groups.get(key) ?? [];
    arr.push(p);
    groups.set(key, arr);
  }
  return [...groups.entries()];
}

function DurationQuickFix({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const update = useUpdateTask();
  const [value, setValue] = useState('30');

  const submit = () => {
    const minutes = Number(value);
    if (!Number.isFinite(minutes) || minutes < 1) return;
    update.mutate(
      { id: taskId, patch: { durationMinutes: Math.round(minutes) } },
      { onSuccess: onDone },
    );
  };

  return (
    <div className="flex items-center gap-1">
      <input
        type="number"
        min={1}
        max={1440}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="Duration in minutes"
        className="h-7 w-16 rounded border border-border bg-canvas px-2 text-xs text-text focus:border-accent focus:outline-none"
      />
      <span className="text-[11px] text-faint">min</span>
      <button
        onClick={submit}
        disabled={update.isPending}
        className="rounded bg-surface-hover px-2 py-1 text-[11px] text-text hover:bg-selected disabled:opacity-40"
      >
        Set
      </button>
    </div>
  );
}

export function AutoScheduleDialog({ onClose }: { onClose: () => void }) {
  const [horizonDays, setHorizonDays] = useState<number>(7);
  const [proposal, setProposal] = useState<ScheduleProposalResult | null>(null);
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = usePreviewSchedule();
  const apply = useApplySchedule();
  const clear = useClearSchedule();

  const runPreview = useCallback(
    (days: number) => {
      setError(null);
      setApplied(false);
      preview.mutate(days, {
        onSuccess: setProposal,
        onError: (e) => setError(e instanceof Error ? e.message : 'Preview failed'),
      });
    },
    [preview],
  );

  // Initial preview on mount.
  useEffect(() => {
    runPreview(horizonDays);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeHorizon = (days: number) => {
    setHorizonDays(days);
    runPreview(days);
  };

  const onApply = () => {
    if (!proposal) return;
    setError(null);
    apply.mutate(
      { horizonDays, proposalHash: proposal.proposalHash },
      {
        onSuccess: (res) => {
          setProposal(res);
          setApplied(true);
        },
        onError: (e) => setError(e instanceof Error ? e.message : 'Apply failed'),
      },
    );
  };

  const onClear = () => {
    setError(null);
    clear.mutate(undefined, {
      onSuccess: () => {
        setApplied(false);
        runPreview(horizonDays);
      },
      onError: (e) => setError(e instanceof Error ? e.message : 'Clear failed'),
    });
  };

  const busy = preview.isPending || apply.isPending || clear.isPending;
  const placements = proposal?.placements ?? [];
  const unplaceable = proposal?.unplaceable ?? [];
  const grouped = groupByDay(placements);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-lg border border-border bg-surface shadow-popover"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Auto-schedule"
      >
        {/* header */}
        <div className="flex items-center gap-2 border-b border-border px-5 py-3">
          <Sparkles size={16} className="text-accent" />
          <h2 className="text-sm font-medium text-text">Auto-schedule</h2>
          <div className="ml-auto flex items-center gap-2">
            <select
              value={horizonDays}
              onChange={(e) => changeHorizon(Number(e.target.value))}
              aria-label="Scheduling horizon"
              disabled={busy}
              className="h-7 rounded border border-border bg-canvas px-2 text-xs text-text focus:outline-none disabled:opacity-40"
            >
              {HORIZONS.map((h) => (
                <option key={h} value={h}>
                  Next {h} days
                </option>
              ))}
            </select>
            <button onClick={onClose} aria-label="Close" className="text-muted hover:text-text">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {busy && (
            <div className="flex items-center gap-2 text-sm text-muted">
              <Loader2 size={14} className="animate-spin" /> Working…
            </div>
          )}

          {error && (
            <div className="mb-3 flex items-start gap-2 rounded border border-overdue/40 bg-overdue/10 px-3 py-2 text-xs text-overdue">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {applied && (
            <div className="mb-3 rounded border border-accent/40 bg-accent-soft px-3 py-2 text-xs text-text">
              Scheduled {placements.length} task{placements.length === 1 ? '' : 's'}. Undo any time
              with “Clear auto-scheduled”.
            </div>
          )}

          {!busy && proposal && placements.length === 0 && unplaceable.length === 0 && (
            <p className="text-sm text-faint">
              Nothing to schedule — every sized task already has a spot.
            </p>
          )}

          {grouped.length > 0 && (
            <div className="mb-4 flex flex-col gap-3">
              {grouped.map(([day, items]) => (
                <div key={day}>
                  <p className="mb-1 text-xs font-semibold text-muted">{day}</p>
                  <div className="flex flex-col gap-1">
                    {items.map((p) => (
                      <div
                        key={`${p.taskId}:${p.start}`}
                        className="flex items-center gap-2 rounded border border-border bg-canvas px-2.5 py-1.5"
                      >
                        <span className="min-w-0 flex-1 truncate text-[13px] text-text">{p.title}</span>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted">
                          {format(new Date(p.start), 'h:mm')}–{format(new Date(p.end), 'h:mm a')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {unplaceable.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-muted">
                Couldn’t place ({unplaceable.length})
              </p>
              <div className="flex flex-col gap-1">
                {unplaceable.map((u) => (
                  <div
                    key={u.taskId}
                    className="flex items-center gap-2 rounded border border-border bg-canvas px-2.5 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-text">{u.title}</p>
                      <p className="truncate text-[11px] text-faint">{u.reason}</p>
                    </div>
                    <DurationQuickFix taskId={u.taskId} onDone={() => runPreview(horizonDays)} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* footer */}
        <div className="flex items-center gap-2 border-t border-border px-5 py-3">
          <button
            onClick={onClear}
            disabled={busy}
            className="rounded-md px-3 py-1.5 text-xs text-muted hover:bg-surface-hover hover:text-text disabled:opacity-40"
          >
            Clear auto-scheduled
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded-md px-3 py-1.5 text-xs text-muted hover:bg-surface-hover hover:text-text"
            >
              {applied ? 'Done' : 'Cancel'}
            </button>
            <button
              onClick={onApply}
              disabled={busy || applied || placements.length === 0}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-40"
            >
              Apply{placements.length > 0 ? ` (${placements.length})` : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
