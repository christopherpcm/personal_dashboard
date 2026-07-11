/**
 * Browser side of two-way calendar sync (Wave 3). Thin wrappers over the
 * shared /v1 client. Types mirror @flowtick/shared/calendarSync — the web app
 * intentionally keeps its own copies (no @flowtick/shared dependency), like
 * the rest of features/*.
 */
import { apiFetch } from '../../lib/api/client';

export type CalendarProvider = 'google' | 'microsoft';

export const CALENDAR_PROVIDERS: CalendarProvider[] = ['google', 'microsoft'];

export const CALENDAR_PROVIDER_LABEL: Record<CalendarProvider, string> = {
  google: 'Google Calendar',
  microsoft: 'Outlook / Microsoft 365',
};

export const CALENDAR_PROVIDER_ENV: Record<CalendarProvider, string[]> = {
  google: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
  microsoft: ['MS_CLIENT_ID', 'MS_CLIENT_SECRET'],
};

export interface CalendarAccountDto {
  id: string;
  provider: CalendarProvider;
  accountEmail: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  busyCount: number;
}

export interface CalendarSyncStatusDto {
  providers: { google: boolean; microsoft: boolean };
  accounts: CalendarAccountDto[];
}

export interface BusyBlock {
  start: string;
  end: string;
  subject?: string | null;
}

export function getStatus(): Promise<CalendarSyncStatusDto> {
  return apiFetch<CalendarSyncStatusDto>('/v1/calendar-sync/status');
}

/** Returns the provider authorize URL to navigate the browser to. */
export async function connect(provider: CalendarProvider): Promise<string> {
  const { authorizeUrl } = await apiFetch<{ authorizeUrl: string }>(
    `/v1/calendar-sync/${provider}/connect`,
    { method: 'POST' },
  );
  return authorizeUrl;
}

export interface SyncResultDto {
  account: CalendarAccountDto;
  pushed: number;
  busy: number;
}

export function syncNow(id: string): Promise<SyncResultDto> {
  return apiFetch<SyncResultDto>(`/v1/calendar-sync/accounts/${id}/sync`, { method: 'POST' });
}

export function disconnect(id: string): Promise<void> {
  return apiFetch<void>(`/v1/calendar-sync/accounts/${id}`, { method: 'DELETE' });
}

export function getBusy(from: string, to: string): Promise<{ busy: BusyBlock[] }> {
  const qs = new URLSearchParams({ from, to }).toString();
  return apiFetch<{ busy: BusyBlock[] }>(`/v1/calendar-sync/busy?${qs}`);
}
