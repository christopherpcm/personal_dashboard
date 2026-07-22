/**
 * Settings → "Calendar sync" section body (Wave 3). Mounted once from
 * SettingsPage inside a <Section>. Per provider: when configured on the
 * server, a Connect button that navigates to the OAuth authorize URL; when
 * not configured, the PushToggle-style "Not configured on the server" hint
 * listing the env vars the operator must set. Connected accounts show email,
 * last sync time/error, a manual "Sync now", and Disconnect.
 */
import { AlertCircle, Calendar, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import {
  CALENDAR_PROVIDERS,
  CALENDAR_PROVIDER_ENV,
  CALENDAR_PROVIDER_LABEL,
  connect,
  disconnect,
  getStatus,
  syncNow,
  type CalendarProvider,
  type CalendarSyncStatusDto,
} from './api';

const buttonClass =
  'rounded-md bg-surface-hover px-3 py-1.5 text-xs text-text transition-colors hover:bg-selected disabled:opacity-40';

function relTime(iso: string | null): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  const diffMin = Math.round((Date.now() - then) / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function CalendarSyncSettings({ isAdmin }: { isAdmin: boolean }) {
  const [status, setStatus] = useState<CalendarSyncStatusDto | 'loading' | 'error'>('loading');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    return getStatus()
      .then(setStatus)
      .catch(() => setStatus('error'));
  }, []);

  useEffect(() => {
    void refresh();
    // Surface the OAuth round-trip result (?calendar=connected|error) and
    // then scrub the query string so a refresh doesn't repeat the banner.
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get('calendar');
    if (outcome === 'connected') setMessage('Calendar connected.');
    else if (outcome === 'error') setMessage('Could not connect that calendar. Please try again.');
    if (outcome) {
      params.delete('calendar');
      const qs = params.toString();
      window.history.replaceState(
        {},
        '',
        window.location.pathname + (qs ? `?${qs}` : ''),
      );
    }
  }, [refresh]);

  const onConnect = async (provider: CalendarProvider) => {
    setMessage(null);
    try {
      const url = await connect(provider);
      window.location.href = url; // leave the SPA for the provider consent screen
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const onSync = async (id: string) => {
    setBusyId(id);
    setMessage(null);
    try {
      const res = await syncNow(id);
      setMessage(`Synced — ${res.pushed} task(s) pushed, ${res.busy} busy block(s).`);
      await refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const onDisconnect = async (id: string) => {
    setBusyId(id);
    setMessage(null);
    try {
      await disconnect(id);
      await refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  if (status === 'loading') {
    return <p className="text-xs text-faint">Loading…</p>;
  }
  if (status === 'error') {
    return <p className="text-xs text-overdue">Could not load calendar sync status.</p>;
  }

  return (
    <>
      <p className="-mt-1 text-xs text-faint">
        Two-way sync: your timed tasks appear on a “FlowTick” calendar in your account, and busy
        times from your calendar overlay the FlowTick calendar.
      </p>

      {CALENDAR_PROVIDERS.filter((provider) => provider !== 'google').map((provider) => {
        const configured = status.providers[provider];
        // Only one account per provider — once connected, hide the "Connect"
        // row entirely (the connected-accounts list below is the only UI).
        if (status.accounts.some((acc) => acc.provider === provider)) return null;
        // Members/project admins can't act on "not configured" — only global
        // admins can set the server env vars, so hide the row entirely for
        // everyone else until it's actually usable.
        if (!configured && !isAdmin) return null;
        return (
          <div key={provider} className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm text-text">
                <Calendar size={14} className="text-muted" />
                {CALENDAR_PROVIDER_LABEL[provider]}
              </p>
              {!configured && isAdmin && (
                <p className="mt-0.5 text-xs text-faint">
                  Not configured on the server (set {CALENDAR_PROVIDER_ENV[provider].join(' + ')}).
                </p>
              )}
            </div>
            <button
              disabled={!configured}
              onClick={() => void onConnect(provider)}
              className={buttonClass}
            >
              Connect
            </button>
          </div>
        );
      })}

      {status.accounts.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          {status.accounts.map((acc) => (
            <div key={acc.id} className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="truncate text-sm text-text">{acc.accountEmail}</p>
                <p className="mt-0.5 flex items-center gap-1 text-xs text-faint">
                  {acc.lastError ? (
                    <>
                      <AlertCircle size={11} className="shrink-0 text-overdue" />
                      <span className="truncate text-overdue">{acc.lastError}</span>
                    </>
                  ) : (
                    <span>
                      {CALENDAR_PROVIDER_LABEL[acc.provider]} · synced {relTime(acc.lastSyncedAt)} ·{' '}
                      {acc.busyCount} busy block(s)
                    </span>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  disabled={busyId === acc.id}
                  onClick={() => void onSync(acc.id)}
                  className={buttonClass}
                  title="Sync now"
                >
                  {busyId === acc.id ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <RefreshCw size={12} />
                  )}
                </button>
                <button
                  disabled={busyId === acc.id}
                  onClick={() => void onDisconnect(acc.id)}
                  className={`${buttonClass} text-overdue`}
                  title="Disconnect"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {message && <p className="text-xs text-muted">{message}</p>}
    </>
  );
}
