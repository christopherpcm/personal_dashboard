/**
 * Thin `/v1` wrappers for the auto-scheduling endpoints. All go through the
 * shared apiFetch (auth + workspace header + envelope unwrap).
 */
import { effectiveTimezone } from '../../lib/timezone';
import { apiFetch } from '../../lib/api/client';
import type { AutoSchedulePrefs, ScheduleProposalResult } from './types';

const browserTz = (): string => effectiveTimezone();

export async function getAutoSchedulePrefs(): Promise<AutoSchedulePrefs> {
  const res = await apiFetch<{ autoSchedule: AutoSchedulePrefs }>('/v1/me/prefs');
  return res.autoSchedule;
}

export async function updateAutoSchedulePrefs(prefs: AutoSchedulePrefs): Promise<AutoSchedulePrefs> {
  const res = await apiFetch<{ autoSchedule: AutoSchedulePrefs }>('/v1/me/prefs', {
    method: 'PATCH',
    body: { autoSchedule: prefs },
  });
  return res.autoSchedule;
}

/** Preview a proposal (apply:false). */
export async function previewSchedule(horizonDays: number): Promise<ScheduleProposalResult> {
  return apiFetch<ScheduleProposalResult>(`/v1/schedule/auto?tz=${encodeURIComponent(browserTz())}`, {
    method: 'POST',
    body: { horizonDays, apply: false },
  });
}

/** Apply a previewed proposal (echoing its hash so a stale apply 409s). */
export async function applySchedule(
  horizonDays: number,
  proposalHash: string,
): Promise<ScheduleProposalResult> {
  return apiFetch<ScheduleProposalResult>(`/v1/schedule/auto?tz=${encodeURIComponent(browserTz())}`, {
    method: 'POST',
    body: { horizonDays, apply: true, proposalHash },
  });
}

export async function clearSchedule(): Promise<{ cleared: number }> {
  return apiFetch<{ cleared: number }>('/v1/schedule/clear', { method: 'POST' });
}
