/**
 * /settings (plan.md §6.9): profile display, workspace switcher, accent-color
 * picker (CSS var swap, persisted), density toggle, Web Push opt-in,
 * export/import, and the client-side app-lock PIN.
 */
import { useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CalendarSync,
  Check,
  Database,
  Download,
  Lock,
  Moon,
  Palette,
  Sun,
  Upload,
  User,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { useAuth } from '../../auth/AuthContext';
import { apiFetch } from '../../lib/api/client';
import {
  allTimezones,
  detectBrowserTimezone,
  effectiveTimezone,
  setSavedTimezone,
  timezoneLabel,
} from '../../lib/timezone';
import { AutoScheduleSettings } from '../autoschedule/AutoScheduleSettings';
import { CalendarSyncSettings } from '../calendarSync/CalendarSyncSettings';
import { ResponsiveShell } from '../../components/layout/ResponsiveShell';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { downloadExport, uploadImport } from './api';
import { clearPin, lockNow, setPin, useAppLock, verifyPin } from './appLock';
import { ACCENTS, setPrefs, usePrefs } from './prefs';
import { disablePush, enablePush, getPushStatus, type PushStatus } from './pushClient';
import { EmailNotificationsSettings } from './EmailNotificationsSettings';
import { WorkspaceMembers } from './WorkspaceMembers';

function Section({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border bg-surface">
      <h2 className="flex items-center gap-2 border-b border-border px-5 py-3 text-sm font-medium text-text">
        <span className="text-muted">{icon}</span>
        {title}
      </h2>
      <div className="flex flex-col gap-4 px-5 py-4">{children}</div>
    </section>
  );
}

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

const buttonClass =
  'rounded-md bg-surface-hover px-3 py-1.5 text-xs text-text transition-colors hover:bg-selected disabled:opacity-40';

// ---------------------------------------------------------------------------
// Web Push toggle
// ---------------------------------------------------------------------------

function PushToggle() {
  const [status, setStatus] = useState<PushStatus | 'loading'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = () =>
    getPushStatus()
      .then(setStatus)
      .catch(() => setStatus('server-disabled'));
  useEffect(() => {
    void refresh();
  }, []);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      if (status === 'subscribed') await disablePush();
      else await enablePush();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const hint =
    status === 'unsupported'
      ? 'This browser does not support Web Push.'
      : status === 'server-disabled'
        ? 'Not configured on the server (VAPID keys missing).'
        : status === 'permission-denied'
          ? 'Notifications are blocked in your browser settings.'
          : 'Reminders and mentions as browser notifications, even when the tab is closed.';

  const disabled =
    busy || status === 'loading' || status === 'unsupported' || status === 'server-disabled' ||
    status === 'permission-denied';

  return (
    <>
      <Row label="Browser push notifications" hint={hint}>
        <button
          role="switch"
          aria-checked={status === 'subscribed'}
          aria-label="Browser push notifications"
          disabled={disabled}
          onClick={() => void toggle()}
          className={`relative h-6 w-11 rounded-full transition-colors disabled:opacity-40 ${
            status === 'subscribed' ? 'bg-accent' : 'bg-surface-hover'
          }`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
              status === 'subscribed' ? 'left-[22px]' : 'left-0.5'
            }`}
          />
        </button>
      </Row>
      {error && <p className="text-xs text-overdue">{error}</p>}
    </>
  );
}

// ---------------------------------------------------------------------------
// App lock
// ---------------------------------------------------------------------------

function AppLockSettings() {
  const { configured } = useAppLock();
  const [pin, setPinValue] = useState('');
  const [idle, setIdle] = useState(10);
  const [current, setCurrent] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const save = async () => {
    setMessage(null);
    if (configured && !(await verifyPin(current))) {
      setMessage('Current PIN is wrong.');
      return;
    }
    if (!/^\d{4,8}$/.test(pin)) {
      setMessage('PIN must be 4–8 digits.');
      return;
    }
    await setPin(pin, idle);
    setPinValue('');
    setCurrent('');
    setMessage('App lock saved.');
  };

  const remove = async () => {
    setMessage(null);
    if (!(await verifyPin(current))) {
      setMessage('Current PIN is wrong.');
      return;
    }
    clearPin();
    setCurrent('');
    setMessage('App lock removed.');
  };

  return (
    <>
      <Row
        label={configured ? 'Change screen-lock PIN' : 'Set a screen-lock PIN'}
        hint="Convenience only — this hides the screen on this browser, it is not a security boundary and anyone with access to this device can bypass it. Your data stays protected by sign-in."
      >
        <div className="flex items-center gap-2">
          {configured && (
            <input
              type="password"
              inputMode="numeric"
              placeholder="Current"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              aria-label="Current PIN"
              className="h-8 w-20 rounded border border-border bg-canvas px-2 text-center text-xs text-text focus:border-accent focus:outline-none"
            />
          )}
          <input
            type="password"
            inputMode="numeric"
            placeholder="New PIN"
            value={pin}
            onChange={(e) => setPinValue(e.target.value)}
            aria-label="New PIN"
            className="h-8 w-20 rounded border border-border bg-canvas px-2 text-center text-xs text-text focus:border-accent focus:outline-none"
          />
          <button onClick={() => void save()} className={buttonClass}>
            Save
          </button>
        </div>
      </Row>
      <Row label="Lock after idle" hint="Minutes of inactivity before the lock screen appears.">
        <select
          value={idle}
          onChange={(e) => setIdle(Number(e.target.value))}
          aria-label="Idle minutes"
          className="h-8 rounded border border-border bg-canvas px-2 text-xs text-text focus:outline-none"
        >
          {[1, 5, 10, 30, 60].map((m) => (
            <option key={m} value={m}>
              {m} min
            </option>
          ))}
        </select>
      </Row>
      {configured && (
        <Row label="Lock / remove">
          <div className="flex items-center gap-2">
            <button onClick={() => lockNow()} className={buttonClass}>
              Lock now
            </button>
            <button onClick={() => void remove()} className={`${buttonClass} text-overdue`}>
              Remove lock
            </button>
          </div>
        </Row>
      )}
      {message && <p className="text-xs text-muted">{message}</p>}
    </>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------


/**
 * Timezone picker. The zone is a per-USER, cross-device setting (users.timezone)
 * rather than "whatever this browser reports", because it decides which day
 * "Today" means AND when the server sends the daily digest. A team can be spread
 * across Kolkata, Santiago, Tokyo and Bogotá; each person needs their own.
 */
function TimezoneRow() {
  const qc = useQueryClient();
  const [tz, setTz] = useState(() => effectiveTimezone());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const zones = useMemo(() => allTimezones(), []);
  const detected = useMemo(() => detectBrowserTimezone(), []);

  const save = async (next: string) => {
    setTz(next);
    setSaving(true);
    setSaved(false);
    try {
      await apiFetch('/v1/me', {
        method: 'PATCH',
        body: { timezone: next },
        skipWorkspaceHeader: true,
      });
      setSavedTimezone(next);
      setSaved(true);
      // Date-scoped views are computed server-side from `tz` — refetch them all
      // so Today/Next-7 immediately reflect the new zone instead of going stale.
      await qc.invalidateQueries();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Row
      label="Time zone"
      hint={
        tz === detected
          ? `Matches this device (${timezoneLabel(detected)}). Used for Today, Next 7 Days and your daily digest email.`
          : `This device is ${timezoneLabel(detected)} — your account stays on ${timezoneLabel(tz)}.`
      }
    >
      <div className="flex items-center gap-2">
        {saving && <span className="text-xs text-faint">Saving…</span>}
        {!saving && saved && <span className="text-xs text-accent">Saved</span>}
        <select
          value={tz}
          onChange={(e) => void save(e.target.value)}
          aria-label="Time zone"
          disabled={saving}
          className="h-8 max-w-52 rounded border border-border bg-canvas px-2 text-xs text-text focus:outline-none"
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {timezoneLabel(z)}
            </option>
          ))}
        </select>
      </div>
    </Row>
  );
}

export function SettingsPage() {
  const { session, provider } = useAuth();
  const prefs = usePrefs();
  const qc = useQueryClient();
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dataMessage, setDataMessage] = useState<string | null>(null);
  const activeRole = workspaces.find((w) => w.id === activeWorkspaceId)?.role;
  const isAdmin = activeRole === 'global_admin';
  // Global admins manage everything; project admins can invite + view
  // members but not change roles or remove people.
  const canViewMembers = activeRole === 'global_admin' || activeRole === 'project_admin';

  const switchWorkspace = (id: string) => {
    if (id === activeWorkspaceId) return;
    setActiveWorkspace(id);
    qc.clear(); // full re-scope: every query belongs to the previous workspace
    // Stay on Settings — everything here is user-level or refetches under the
    // new workspace scope. (The profile-menu switcher still lands on /today.)
  };

  const onImportFile = async (file: File | null) => {
    if (!file) return;
    setDataMessage('Importing…');
    try {
      const summary = await uploadImport(file, provider.getToken());
      setDataMessage(
        `Imported ${summary.tasks} tasks, ${summary.lists} lists, ${summary.tags} tags, ${summary.habits} habits.`,
      );
      void qc.invalidateQueries();
    } catch (err) {
      setDataMessage(err instanceof Error ? err.message : 'Import failed.');
    }
  };

  return (
    <ResponsiveShell sidebar={null} detail={null}>
      <main className="min-w-0 flex-1 overflow-y-auto bg-canvas">
        <div className="mx-auto flex max-w-2xl flex-col gap-4 px-6 py-8">
          <h1 className="text-lg font-semibold text-text">Settings</h1>

            <Section icon={<User size={15} />} title="Profile & workspace">
              <Row label={session?.profile.displayName ?? 'User'} hint={session?.profile.email}>
                <span className="rounded-full bg-accent-soft px-2.5 py-1 text-xs text-accent">
                  Signed in
                </span>
              </Row>
              <TimezoneRow />
              <Row label="Workspace" hint="Switching re-scopes the whole app.">
                <select
                  value={activeWorkspaceId ?? ''}
                  onChange={(e) => switchWorkspace(e.target.value)}
                  aria-label="Active workspace"
                  className="h-8 max-w-52 rounded border border-border bg-canvas px-2 text-xs text-text focus:outline-none"
                >
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </Row>
            </Section>

            {canViewMembers && (
              <Section icon={<Users size={15} />} title="Members">
                <p className="-mt-1 text-xs text-faint">
                  Invite people to this workspace by email; they join on first sign-in. Add them to
                  specific projects from a project’s Members panel.
                </p>
                <WorkspaceMembers canManageRoles={isAdmin} />
              </Section>
            )}

            <Section icon={<Palette size={15} />} title="Appearance">
              <Row label="Theme" hint="Dark is the default; light mirrors it in a clean near-white palette.">
                <div className="flex overflow-hidden rounded-md border border-border" role="radiogroup" aria-label="Theme">
                  {([
                    { id: 'dark', label: 'Dark', icon: <Moon size={13} /> },
                    { id: 'light', label: 'Light', icon: <Sun size={13} /> },
                  ] as const).map((t) => (
                    <button
                      key={t.id}
                      role="radio"
                      aria-checked={prefs.theme === t.id}
                      onClick={() => setPrefs({ theme: t.id })}
                      className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors ${
                        prefs.theme === t.id ? 'bg-accent text-white' : 'text-muted hover:bg-surface-hover'
                      }`}
                    >
                      {t.icon}
                      {t.label}
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="Accent color" hint="Applies everywhere the blue accent is used.">
                <div className="flex items-center gap-2" role="radiogroup" aria-label="Accent color">
                  {ACCENTS.map((a) => (
                    <button
                      key={a.id}
                      role="radio"
                      aria-checked={prefs.accentId === a.id}
                      aria-label={a.name}
                      title={a.name}
                      onClick={() => setPrefs({ accentId: a.id })}
                      className={`flex h-7 w-7 items-center justify-center rounded-full transition-transform hover:scale-110 ${
                        prefs.accentId === a.id ? 'ring-2 ring-white/70 ring-offset-2 ring-offset-surface' : ''
                      }`}
                      style={{ backgroundColor: a.accent }}
                    >
                      {prefs.accentId === a.id && <Check size={14} className="text-white" />}
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="Density" hint="Compact shrinks row heights and spacing.">
                <div className="flex overflow-hidden rounded-md border border-border" role="radiogroup" aria-label="Density">
                  {(['comfortable', 'compact'] as const).map((d) => (
                    <button
                      key={d}
                      role="radio"
                      aria-checked={prefs.density === d}
                      onClick={() => setPrefs({ density: d })}
                      className={`px-3 py-1.5 text-xs capitalize transition-colors ${
                        prefs.density === d ? 'bg-accent text-white' : 'text-muted hover:bg-surface-hover'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </Row>
            </Section>

            <Section icon={<Bell size={15} />} title="Notifications">
              <PushToggle />
              <Row
                label="Daily digest"
                hint="“Plan your day” arrives in the bell each morning (8am) when you have due or overdue tasks."
              >
                <span className="text-xs text-faint">On for everyone</span>
              </Row>
            </Section>

            <Section icon={<CalendarSync size={15} />} title="Calendar sync">
              <CalendarSyncSettings isAdmin={isAdmin} />
            </Section>

            <EmailNotificationsSettings />

            <AutoScheduleSettings />

            <Section icon={<Database size={15} />} title="Data">
              <Row label="Export" hint="Your lists, tasks, tags and habits in this workspace.">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      void downloadExport('json', provider.getToken()).catch((e: Error) =>
                        setDataMessage(e.message),
                      )
                    }
                    className={buttonClass}
                  >
                    <Download size={12} className="mr-1 inline" /> JSON
                  </button>
                  <button
                    onClick={() =>
                      void downloadExport('csv', provider.getToken()).catch((e: Error) =>
                        setDataMessage(e.message),
                      )
                    }
                    className={buttonClass}
                  >
                    <Download size={12} className="mr-1 inline" /> CSV
                  </button>
                </div>
              </Row>
              <Row label="Import" hint="A FlowTick JSON export (lossless) or a CSV of tasks.">
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".json,.csv,application/json,text/csv"
                    className="hidden"
                    onChange={(e) => void onImportFile(e.target.files?.[0] ?? null)}
                  />
                  <button onClick={() => fileRef.current?.click()} className={buttonClass}>
                    <Upload size={12} className="mr-1 inline" /> Choose file…
                  </button>
                </>
              </Row>
              {dataMessage && <p className="text-xs text-muted">{dataMessage}</p>}
            </Section>

            <Section icon={<Lock size={15} />} title="App lock">
              <AppLockSettings />
            </Section>
          </div>
      </main>
    </ResponsiveShell>
  );
}
