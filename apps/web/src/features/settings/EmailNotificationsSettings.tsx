/**
 * Settings → "Email notifications" section. Self-contained card (SettingsPage
 * mounts it with a single line), mirroring AutoScheduleSettings. Persists to
 * users.prefs.email server-side (PATCH /v1/me/prefs) so the master switch and
 * per-event toggles follow the user across devices.
 *
 * The master `enabled` switch gates delivery; when it's off the per-event
 * toggles are dimmed/disabled (their stored values persist, just moot). Email is
 * only actually sent when the server has SES configured — this UI is prefs only.
 */
import { Mail } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { DEFAULT_EMAIL_PREFS, useEmailPrefs, useUpdateEmailPrefs, type EmailPrefs } from './emailPrefs';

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

function Switch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`relative h-6 w-11 rounded-full transition-colors disabled:opacity-40 ${
        checked ? 'bg-accent' : 'bg-surface-hover'
      }`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
          checked ? 'left-[22px]' : 'left-0.5'
        }`}
      />
    </button>
  );
}

// Per-event toggles, in display order. `enabled` (master) is rendered separately.
const EVENT_TOGGLES: { key: keyof EmailPrefs; label: string; hint: string }[] = [
  { key: 'reminders', label: 'Task reminders', hint: 'Emails for tasks with a reminder time.' },
  { key: 'digest', label: 'Daily digest', hint: 'Your “plan your day” summary each morning.' },
  { key: 'assignments', label: 'Task assignments', hint: 'When someone assigns a task to you.' },
  { key: 'mentions', label: 'Mentions', hint: 'When someone @-mentions you in a comment.' },
  { key: 'projectAdds', label: 'Added to a project', hint: 'When you’re added to a project.' },
];

export function EmailNotificationsSettings() {
  const { data } = useEmailPrefs();
  const update = useUpdateEmailPrefs();
  const [draft, setDraft] = useState<EmailPrefs>(DEFAULT_EMAIL_PREFS);

  // Hydrate the local draft whenever the server value arrives/changes.
  useEffect(() => {
    if (data) setDraft(data);
  }, [data]);

  const commit = (next: EmailPrefs) => {
    setDraft(next);
    update.mutate(next);
  };

  const enabled = draft.enabled;

  return (
    <section className="rounded-lg border border-border bg-surface">
      <h2 className="flex items-center gap-2 border-b border-border px-5 py-3 text-sm font-medium text-text">
        <span className="text-muted">
          <Mail size={15} />
        </span>
        Email notifications
      </h2>
      <div className="flex flex-col gap-4 px-5 py-4">
        <Row
          label="Enable email notifications"
          hint="The master switch. When off, no notification emails are sent (transactional emails like workspace invites still are)."
        >
          <Switch
            checked={enabled}
            label="Enable email notifications"
            onToggle={() => commit({ ...draft, enabled: !enabled })}
          />
        </Row>

        {EVENT_TOGGLES.map(({ key, label, hint }) => (
          <div key={key} className={enabled ? '' : 'opacity-50'}>
            <Row label={label} hint={hint}>
              <Switch
                checked={draft[key]}
                disabled={!enabled}
                label={label}
                onToggle={() => commit({ ...draft, [key]: !draft[key] })}
              />
            </Row>
          </div>
        ))}
      </div>
    </section>
  );
}
