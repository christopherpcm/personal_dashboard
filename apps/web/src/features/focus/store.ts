/**
 * Pomodoro + stopwatch client state (plan.md §6.7), persisted to localStorage.
 *
 * Timestamp-derived, never setInterval-decremented: the store keeps the phase
 * plus wall-clock anchors (start / planned end / accumulated pause), and the UI
 * derives remaining/elapsed seconds from Date.now() on a render tick. This is
 * what lets a running session survive a tab refresh — we rehydrate from
 * localStorage and recompute, rather than trusting an in-memory countdown.
 *
 * The store owns the timer machine; it does NOT talk to the network. The page
 * subscribes to phase transitions and writes focus records via the API layer.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Phase = 'work' | 'shortBreak' | 'longBreak';
export type Mode = 'pomo' | 'stopwatch';

export interface FocusSettings {
  workMin: number;
  shortBreakMin: number;
  longBreakMin: number;
  /** Long break after this many completed work phases. */
  longBreakInterval: number;
  soundEnabled: boolean;
}

export const DEFAULT_SETTINGS: FocusSettings = {
  workMin: 25,
  shortBreakMin: 5,
  longBreakMin: 15,
  longBreakInterval: 4,
  soundEnabled: true,
};

const MIN = 60_000;

/** What (if anything) the running/next session is linked to. */
export interface Link {
  kind: 'task' | 'habit';
  id: string;
  label: string;
}

/**
 * A live timer session. For pomo, `endsAt` is the planned phase end (moving
 * target when paused). For stopwatch there is no end; elapsed grows unbounded.
 */
export interface Session {
  mode: Mode;
  phase: Phase;
  /** ms epoch when the CURRENT run segment began (updated on resume). */
  segmentStartedAt: number;
  /** ms epoch of the very first start of this phase (for the focus record). */
  phaseStartedAt: number;
  /** Planned phase length in ms (pomo only; 0 for stopwatch). */
  plannedMs: number;
  /** Accumulated elapsed ms from previous run segments (before the current). */
  accumulatedMs: number;
  /** Non-null while paused — ms epoch of the pause. */
  pausedAt: number | null;
  link: Link | null;
}

interface FocusState {
  settings: FocusSettings;
  session: Session | null;
  /** Completed WORK pomos in the current cycle → drives long-break cadence. */
  completedWorkCount: number;
  /** Draft link chosen before starting (persisted so refresh keeps it). */
  pendingLink: Link | null;

  updateSettings: (patch: Partial<FocusSettings>) => void;
  setPendingLink: (link: Link | null) => void;

  start: (mode: Mode, phase: Phase) => void;
  pause: () => void;
  resume: () => void;
  /** Clear the session without side effects (caller records the result). */
  clear: () => void;
  /** Advance the pomo cycle after a completed WORK phase. */
  bumpWorkCount: () => void;
  resetCycle: () => void;
}

export function phaseMs(settings: FocusSettings, phase: Phase): number {
  switch (phase) {
    case 'work':
      return settings.workMin * MIN;
    case 'shortBreak':
      return settings.shortBreakMin * MIN;
    case 'longBreak':
      return settings.longBreakMin * MIN;
  }
}

/**
 * Elapsed ms of the running session at `now`, accounting for pause. Pure — the
 * single source of truth for both the countdown and the recorded duration.
 */
export function elapsedMs(session: Session, now: number): number {
  const anchor = session.pausedAt ?? now;
  return session.accumulatedMs + Math.max(0, anchor - session.segmentStartedAt);
}

/** Remaining ms for a pomo phase (never negative). Stopwatch → Infinity. */
export function remainingMs(session: Session, now: number): number {
  if (session.mode === 'stopwatch') return Number.POSITIVE_INFINITY;
  return Math.max(0, session.plannedMs - elapsedMs(session, now));
}

/** Which phase follows a completed WORK phase, given the cycle count. */
export function nextBreakPhase(settings: FocusSettings, completedWorkCount: number): Phase {
  return completedWorkCount > 0 && completedWorkCount % settings.longBreakInterval === 0
    ? 'longBreak'
    : 'shortBreak';
}

export const useFocusStore = create<FocusState>()(
  persist(
    (set, get) => ({
      settings: DEFAULT_SETTINGS,
      session: null,
      completedWorkCount: 0,
      pendingLink: null,

      updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      setPendingLink: (link) => set({ pendingLink: link }),

      start: (mode, phase) => {
        const now = Date.now();
        const { settings, pendingLink } = get();
        set({
          session: {
            mode,
            phase,
            segmentStartedAt: now,
            phaseStartedAt: now,
            plannedMs: mode === 'stopwatch' ? 0 : phaseMs(settings, phase),
            accumulatedMs: 0,
            pausedAt: null,
            // breaks are never linked to a task/habit
            link: phase === 'work' ? pendingLink : null,
          },
        });
      },

      pause: () =>
        set((s) => {
          if (!s.session || s.session.pausedAt !== null) return s;
          return { session: { ...s.session, pausedAt: Date.now() } };
        }),

      resume: () =>
        set((s) => {
          if (!s.session || s.session.pausedAt === null) return s;
          const now = Date.now();
          const pausedFor = now - s.session.pausedAt;
          return {
            session: {
              ...s.session,
              // shift the segment start forward by the paused duration so
              // elapsed math stays correct without decrementing anything.
              segmentStartedAt: s.session.segmentStartedAt + pausedFor,
              pausedAt: null,
            },
          };
        }),

      clear: () => set({ session: null }),
      bumpWorkCount: () => set((s) => ({ completedWorkCount: s.completedWorkCount + 1 })),
      resetCycle: () => set({ completedWorkCount: 0 }),
    }),
    {
      name: 'flowtick-focus',
      // settings + running session + cycle survive refresh; pendingLink too.
      partialize: (s) => ({
        settings: s.settings,
        session: s.session,
        completedWorkCount: s.completedWorkCount,
        pendingLink: s.pendingLink,
      }),
    },
  ),
);
