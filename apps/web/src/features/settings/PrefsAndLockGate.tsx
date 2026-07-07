/**
 * Boot-time appearance prefs + app-lock gate (plan.md §6.9). Wrapped around
 * <App/> in main.tsx: applies the persisted accent/density CSS vars, tracks
 * idle time, and renders the PIN unlock overlay while locked.
 */
import { Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { getLockConfig, lockNow, unlock, useAppLock, verifyPin } from './appLock';
import { applyPrefs } from './prefs';

function UnlockScreen() {
  const [pin, setPinValue] = useState('');
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await verifyPin(pin)) {
      setPinValue('');
      unlock();
    } else {
      setError(true);
      setPinValue('');
      inputRef.current?.focus();
    }
  };

  return (
    <div
      role="dialog"
      aria-label="App locked"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-5 bg-canvas"
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-surface">
        <Lock size={24} className="text-muted" />
      </div>
      <div className="text-center">
        <p className="text-[15px] font-medium text-text">FlowTick is locked</p>
        <p className="mt-1 text-xs text-faint">Enter your PIN to continue</p>
      </div>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col items-center gap-3">
        <input
          ref={inputRef}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={pin}
          onChange={(e) => {
            setPinValue(e.target.value);
            setError(false);
          }}
          aria-label="PIN"
          className={`h-11 w-44 rounded-lg border bg-surface text-center text-lg tracking-[0.4em] text-text focus:outline-none ${
            error ? 'border-overdue' : 'border-border focus:border-accent'
          }`}
        />
        {error && <p className="text-xs text-overdue">Wrong PIN — try again</p>}
        <button
          type="submit"
          className="h-9 w-44 rounded-lg bg-accent text-sm font-medium text-white hover:bg-accent-hover"
        >
          Unlock
        </button>
      </form>
      <p className="max-w-xs text-center text-[11px] text-faint">
        This lock is a convenience screen, not encryption — your account stays protected by your
        sign-in.
      </p>
    </div>
  );
}

export function PrefsAndLockGate({ children }: { children: ReactNode }) {
  const { locked } = useAppLock();

  // apply persisted accent/density once at boot
  useEffect(() => {
    applyPrefs();
  }, []);

  // idle timer -> lock
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (timer) clearTimeout(timer);
      const config = getLockConfig();
      if (!config || config.idleMinutes <= 0) return;
      timer = setTimeout(() => lockNow(), config.idleMinutes * 60_000);
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'wheel'];
    events.forEach((ev) => window.addEventListener(ev, arm, { passive: true }));
    arm();
    return () => {
      if (timer) clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, arm));
    };
  }, []);

  return (
    <>
      {children}
      {locked && <UnlockScreen />}
    </>
  );
}
