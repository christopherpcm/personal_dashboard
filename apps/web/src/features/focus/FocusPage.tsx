/**
 * /focus — Pomodoro + Stopwatch (plan.md §6.7, §10 tokens).
 *
 * The countdown is timestamp-derived: the store holds wall-clock anchors and
 * this component only re-reads Date.now() on a display tick — it never
 * decrements a counter, so a running session survives a tab refresh. When a
 * pomo phase runs out we record it, chime/notify, advance the cycle and move to
 * the next phase. Abandon records completed=false; a finished stopwatch records
 * completed=true.
 *
 * Below the timer: today/this-week totals, average session, pomo completion
 * rate, a 14-day SVG sparkline, and the recent-records list.
 */
import { Coffee, Link2, Pause, Play, RotateCcw, Settings, SkipForward, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { OfflineBanner } from '../../components/OfflineBanner';
import { IconRail } from '../../components/rail/IconRail';
import { useAuth } from '../../auth/AuthContext';
import {
  useCreateFocusRecord,
  useFocusHabitEvents,
  useFocusRecords,
  useFocusStats,
} from './api';
import { FocusSparkline } from './FocusSparkline';
import { LinkPicker } from './LinkPicker';
import { ensureNotificationPermission, notificationState, playChime, showNotification } from './notify';
import {
  elapsedMs,
  nextBreakPhase,
  phaseMs,
  remainingMs,
  useFocusStore,
  type Mode,
  type Phase,
  type Session,
} from './store';
import type { CreateFocusInput } from './types';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const PHASE_LABEL: Record<Phase, string> = {
  work: 'Focus',
  shortBreak: 'Short Break',
  longBreak: 'Long Break',
};

function fmtClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function fmtDuration(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.round((totalSec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Re-render every `ms` (display only — no state mutation happens here). */
function useTick(active: boolean, ms = 250): void {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}

// ---------------------------------------------------------------------------
// Progress ring
// ---------------------------------------------------------------------------

function Ring({ progress, children }: { progress: number; children: React.ReactNode }) {
  const R = 120;
  const stroke = 8;
  const r = R - stroke;
  const c = 2 * Math.PI * r;
  const clamped = Math.min(1, Math.max(0, progress));
  return (
    <div className="relative" style={{ width: R * 2, height: R * 2 }}>
      <svg width={R * 2} height={R * 2} className="-rotate-90">
        <circle cx={R} cy={R} r={r} fill="none" stroke="var(--surface)" strokeWidth={stroke} />
        <circle
          cx={R}
          cy={R}
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - clamped)}
          style={{ transition: 'stroke-dashoffset 0.3s linear' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings panel
// ---------------------------------------------------------------------------

function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { settings, updateSettings } = useFocusStore();
  const numField = (
    label: string,
    key: 'workMin' | 'shortBreakMin' | 'longBreakMin' | 'longBreakInterval',
    max: number,
    suffix: string,
  ) => (
    <label className="flex items-center justify-between text-sm text-text">
      <span>{label}</span>
      <span className="flex items-center gap-2">
        <input
          type="number"
          min={1}
          max={max}
          value={settings[key]}
          onChange={(e) =>
            updateSettings({ [key]: Math.max(1, Math.min(max, Number(e.target.value))) })
          }
          className="h-8 w-16 rounded border border-border bg-canvas px-2 text-sm text-text focus:border-accent focus:outline-none"
          aria-label={label}
        />
        <span className="w-16 text-xs text-muted">{suffix}</span>
      </span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Timer settings"
        className="w-[360px] rounded bg-surface p-4 shadow-popover"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-sm font-semibold text-text">Timer Settings</h2>
        <div className="flex flex-col gap-3">
          {numField('Focus', 'workMin', 180, 'minutes')}
          {numField('Short break', 'shortBreakMin', 60, 'minutes')}
          {numField('Long break', 'longBreakMin', 120, 'minutes')}
          {numField('Long break after', 'longBreakInterval', 12, 'pomos')}
          <label className="flex items-center gap-2 text-sm text-text">
            <input
              type="checkbox"
              checked={settings.soundEnabled}
              onChange={(e) => updateSettings({ soundEnabled: e.target.checked })}
              className="accent-[#4772FA]"
            />
            Play sound at phase end
          </label>
        </div>
        <div className="mt-4 flex justify-end">
          <button
            onClick={onClose}
            className="h-8 rounded bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded bg-surface px-4 py-3">
      <div className="text-lg font-semibold text-text">{value}</div>
      <div className="text-xs text-muted">{label}</div>
    </div>
  );
}

function StatsSection() {
  const { data: stats } = useFocusStats(30);
  const { data: records } = useFocusRecords(20);

  const todayIso = new Date().toISOString().slice(0, 10);
  const todaySec =
    stats?.trend.filter((p) => p.bucketStart === todayIso).reduce((a, p) => a + p.totalSec, 0) ?? 0;
  // last 7 local days including today
  const weekSec = useMemo(() => {
    if (!stats) return 0;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 6);
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    return stats.trend
      .filter((p) => p.bucketStart >= cutoffIso)
      .reduce((a, p) => a + p.totalSec, 0);
  }, [stats]);

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-10">
      <h2 className="mb-3 mt-2 text-sm font-semibold text-text">Statistics</h2>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <StatBox label="Today" value={fmtDuration(todaySec)} />
        <StatBox label="This week" value={fmtDuration(weekSec)} />
        <StatBox
          label="Avg session"
          value={stats ? fmtDuration(stats.avgSessionSec) : '—'}
        />
        <StatBox
          label="Pomo completion"
          value={
            stats && stats.pomoCount > 0
              ? `${Math.round(stats.pomoCompletionRate * 100)}%`
              : '—'
          }
        />
      </div>

      <h3 className="mb-2 mt-6 text-xs font-medium text-muted">Focus time · last 14 days</h3>
      <div className="rounded bg-surface px-3 py-3">
        {stats ? (
          <FocusSparkline trend={stats.trend} />
        ) : (
          <p className="text-sm text-faint">Loading…</p>
        )}
      </div>

      <h3 className="mb-2 mt-6 text-xs font-medium text-muted">Recent sessions</h3>
      <div className="rounded bg-surface">
        {!records && <p className="px-4 py-3 text-sm text-faint">Loading…</p>}
        {records && records.length === 0 && (
          <p className="px-4 py-3 text-sm text-faint">
            No focus sessions yet — start the timer above.
          </p>
        )}
        {records?.map((r) => (
          <div
            key={r.id}
            className="flex h-11 items-center gap-3 border-b border-border px-4 last:border-0"
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                r.completed ? 'bg-success' : 'bg-faint'
              }`}
              title={r.completed ? 'Completed' : 'Abandoned'}
            />
            <span className="w-20 shrink-0 text-xs uppercase tracking-wide text-muted">
              {r.type === 'pomo' ? 'Pomo' : 'Stopwatch'}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm text-text">
              {fmtDuration(r.durationSec)}
            </span>
            <span className="shrink-0 text-xs text-faint">
              {new Date(r.startedAt).toLocaleString(undefined, {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Timer card
// ---------------------------------------------------------------------------

function TimerCard() {
  const {
    settings,
    session,
    pendingLink,
    completedWorkCount,
    setPendingLink,
    start,
    pause,
    resume,
    clear,
    bumpWorkCount,
    resetCycle,
  } = useFocusStore();

  const createRecord = useCreateFocusRecord();
  const [mode, setMode] = useState<Mode>('pomo');
  const [showSettings, setShowSettings] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [notifPerm, setNotifPerm] = useState(notificationState());

  const running = session !== null && session.pausedAt === null;
  useTick(running);

  // Guards a single transition per phase-end.
  const transitioned = useRef(false);
  useEffect(() => {
    transitioned.current = false;
  }, [session?.phaseStartedAt]);

  const recordSession = useCallback(
    (s: Session, completed: boolean, durationSec: number) => {
      if (durationSec < 1) return;
      const body: CreateFocusInput = {
        type: s.mode,
        startedAt: new Date(s.phaseStartedAt).toISOString(),
        durationSec,
        completed,
      };
      if (s.link?.kind === 'task') body.taskId = s.link.id;
      if (s.link?.kind === 'habit') body.habitId = s.link.id;
      createRecord.mutate(body);
    },
    [createRecord],
  );

  // Auto-complete a pomo phase when it hits zero.
  useEffect(() => {
    if (!session || session.mode !== 'pomo' || session.pausedAt !== null) return;
    if (transitioned.current) return;
    const check = () => {
      if (transitioned.current || !session) return;
      if (remainingMs(session, Date.now()) > 0) return;
      transitioned.current = true;

      const wasWork = session.phase === 'work';
      const durationSec = Math.round(session.plannedMs / 1000);
      if (wasWork) recordSession(session, true, durationSec);

      if (settings.soundEnabled) playChime();
      showNotification(
        wasWork ? 'Focus complete' : 'Break over',
        wasWork ? 'Time for a break.' : 'Back to focus.',
      );

      if (wasWork) {
        bumpWorkCount();
        const next = nextBreakPhase(settings, completedWorkCount + 1);
        start('pomo', next);
      } else {
        if (session.phase === 'longBreak') resetCycle();
        clear(); // idle until user starts the next focus
      }
    };
    const id = setInterval(check, 250);
    check();
    return () => clearInterval(id);
  }, [session, settings, completedWorkCount, recordSession, bumpWorkCount, start, clear, resetCycle]);

  const now = Date.now();
  const phase: Phase = session?.phase ?? 'work';
  const displayMode: Mode = session?.mode ?? mode;

  const remaining = session && session.mode === 'pomo' ? remainingMs(session, now) / 1000 : 0;
  const elapsed = session ? elapsedMs(session, now) / 1000 : 0;
  const progress =
    session && session.mode === 'pomo' && session.plannedMs > 0
      ? elapsedMs(session, now) / session.plannedMs
      : 0;

  const bigLabel =
    session?.mode === 'stopwatch'
      ? fmtClock(elapsed)
      : session
        ? fmtClock(remaining)
        : fmtClock(mode === 'pomo' ? phaseMs(settings, 'work') / 1000 : 0);

  const abandon = () => {
    if (!session) return;
    const durationSec = Math.round(elapsedMs(session, Date.now()) / 1000);
    // stopwatch stop = a completed session; pomo abandon = incomplete
    const completed = session.mode === 'stopwatch';
    if (session.phase === 'work' || session.mode === 'stopwatch') {
      recordSession(session, completed, durationSec);
    }
    if (session.mode === 'pomo' && session.phase !== 'work') resetCycle();
    clear();
  };

  const skip = () => {
    if (!session || session.mode !== 'pomo') return;
    if (session.phase === 'work') {
      // skipping a focus phase does not credit a completed pomo
      bumpWorkCount();
      start('pomo', nextBreakPhase(settings, completedWorkCount + 1));
    } else {
      if (session.phase === 'longBreak') resetCycle();
      start('pomo', 'work');
    }
  };

  const beginPomo = () => start('pomo', 'work');
  const beginStopwatch = () => start('stopwatch', 'work');

  const requestNotif = async () => {
    const state = await ensureNotificationPermission();
    setNotifPerm(state);
  };

  const linkChip = session?.phase === 'work' ? (session.link ?? pendingLink) : pendingLink;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-6 pt-8">
      {/* mode + settings toolbar */}
      <div className="mb-6 flex w-full items-center">
        <div className="flex gap-1 rounded bg-surface p-1">
          {(
            [
              ['pomo', 'Pomodoro'],
              ['stopwatch', 'Stopwatch'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              onClick={() => {
                if (session) return; // can't switch mode mid-session
                setMode(m);
              }}
              disabled={session !== null && displayMode !== m}
              className={`h-8 rounded px-4 text-sm transition-colors ${
                displayMode === m
                  ? 'bg-accent text-white'
                  : 'text-muted hover:text-text disabled:opacity-40'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button
          aria-label="Timer settings"
          onClick={() => setShowSettings(true)}
          className="flex h-8 w-8 items-center justify-center rounded text-muted hover:bg-surface-hover hover:text-text"
        >
          <Settings size={18} />
        </button>
      </div>

      {/* phase pill */}
      {displayMode === 'pomo' && (
        <div
          className={`mb-4 flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
            phase === 'work' ? 'bg-accent-soft text-accent' : 'bg-surface text-success'
          }`}
        >
          {phase !== 'work' && <Coffee size={13} />}
          {PHASE_LABEL[phase]}
          {settings.longBreakInterval > 0 && (
            <span className="text-faint">
              · {completedWorkCount % settings.longBreakInterval || settings.longBreakInterval}/
              {settings.longBreakInterval}
            </span>
          )}
        </div>
      )}

      {/* ring / clock */}
      <Ring progress={displayMode === 'pomo' ? progress : running ? 1 : 0}>
        <div className="text-5xl font-light tabular-nums text-text">{bigLabel}</div>
        {session?.pausedAt !== null && session !== undefined && (
          <div className="mt-1 text-xs uppercase tracking-widest text-muted">Paused</div>
        )}
      </Ring>

      {/* link chip */}
      <button
        onClick={() => setShowLink(true)}
        disabled={session !== null && session.phase !== 'work'}
        className="mt-5 flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-xs text-muted hover:text-text disabled:opacity-40"
      >
        <Link2 size={13} />
        {linkChip ? `Linked: ${linkChip.label}` : 'Link a task or habit'}
      </button>

      {/* controls */}
      <div className="mt-6 flex items-center gap-3">
        {!session && (
          <button
            onClick={displayMode === 'pomo' ? beginPomo : beginStopwatch}
            className="flex h-12 items-center gap-2 rounded-full bg-accent px-8 text-sm font-semibold text-white hover:bg-accent-hover"
          >
            <Play size={18} /> Start
          </button>
        )}
        {session && (
          <>
            {session.pausedAt === null ? (
              <button
                onClick={pause}
                aria-label="Pause"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-white hover:bg-accent-hover"
              >
                <Pause size={20} />
              </button>
            ) : (
              <button
                onClick={resume}
                aria-label="Resume"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-white hover:bg-accent-hover"
              >
                <Play size={20} />
              </button>
            )}
            {session.mode === 'pomo' && (
              <button
                onClick={skip}
                aria-label="Skip phase"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-surface text-muted hover:bg-surface-hover hover:text-text"
              >
                <SkipForward size={18} />
              </button>
            )}
            <button
              onClick={abandon}
              aria-label={session.mode === 'stopwatch' ? 'Stop' : 'Abandon'}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-surface text-muted hover:bg-surface-hover hover:text-danger"
            >
              {session.mode === 'stopwatch' ? <Square size={17} /> : <RotateCcw size={18} />}
            </button>
          </>
        )}
      </div>

      {/* notification permission nudge */}
      {notifPerm === 'default' && (
        <button
          onClick={() => void requestNotif()}
          className="mt-4 text-xs text-accent hover:underline"
        >
          Enable browser notifications for phase-end alerts
        </button>
      )}
      {notifPerm === 'denied' && (
        <p className="mt-4 text-xs text-faint">
          Notifications blocked — sound still plays if enabled.
        </p>
      )}

      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}
      {showLink && (
        <LinkPicker
          current={linkChip}
          onPick={(link) => {
            setPendingLink(link);
          }}
          onClose={() => setShowLink(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function FocusPage() {
  const { offline } = useAuth();
  useFocusHabitEvents();

  return (
    <div className="flex h-full flex-col">
      {offline && <OfflineBanner />}
      <div className="flex min-h-0 flex-1">
        <IconRail />
        <main className="min-w-0 flex-1 overflow-y-auto bg-canvas">
          <TimerCard />
          <div className="mt-8 border-t border-border pt-2">
            <StatsSection />
          </div>
        </main>
      </div>
    </div>
  );
}
