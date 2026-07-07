/**
 * TanStack Query hooks for /v1/focus + the link-target pickers.
 *
 * Focus records are owner-private and NOT broadcast over SSE (the event set has
 * no `focus` entity), so record/stats caches are invalidated locally after a
 * POST. Habit link targets come from the live /v1/habits API and are refreshed
 * on habit SSE events. Task link targets are a best-effort read of /v1/tasks:
 * that route lives on the tasks branch and 404s here until it merges, so the
 * picker degrades to an empty list rather than erroring.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { apiFetch, ApiError } from '../../lib/api/client';
import { connectEvents } from '../../lib/sse/events';
import type { CreateFocusInput, FocusRecord, FocusStats, LinkTarget } from './types';

/** Minutes east of UTC for the client — passed so stats bucket on local days. */
function tzOffsetMinutes(): number {
  // getTimezoneOffset is minutes WEST of UTC; the API wants minutes EAST.
  return -new Date().getTimezoneOffset();
}

export function useCreateFocusRecord() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateFocusInput) =>
      apiFetch<{ record: FocusRecord }>('/v1/focus', { method: 'POST', body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['focus'] }),
  });
}

export function useFocusRecords(limit = 20) {
  return useQuery({
    queryKey: ['focus', 'records', limit],
    queryFn: () =>
      apiFetch<{ records: FocusRecord[] }>(`/v1/focus?limit=${limit}`).then((r) => r.records),
  });
}

/**
 * Focus stats over a window ending now. `days` sets the from bound; `bucket`
 * defaults to day so the 14-day sparkline gets one point per local day.
 */
export function useFocusStats(days = 30) {
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  const params = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
    bucket: 'day',
    tzOffsetMinutes: String(tzOffsetMinutes()),
  });
  return useQuery({
    queryKey: ['focus', 'stats', days],
    queryFn: () =>
      apiFetch<{ stats: FocusStats }>(`/v1/focus/stats?${params.toString()}`).then(
        (r) => r.stats,
      ),
  });
}

interface HabitLite {
  id: string;
  name: string;
  icon: string | null;
  archivedAt: string | null;
}

/** Active habits, as link targets. Uses the live /v1/habits API. */
export function useHabitLinkTargets() {
  return useQuery({
    queryKey: ['habits', 'list', false],
    queryFn: () =>
      apiFetch<{ habits: HabitLite[] }>('/v1/habits').then((r) =>
        r.habits
          .filter((h) => h.archivedAt === null)
          .map<LinkTarget>((h) => ({
            kind: 'habit',
            id: h.id,
            label: h.name,
            icon: h.icon,
          })),
      ),
  });
}

interface TaskLite {
  id: string;
  title: string;
}

/**
 * Open tasks as link targets, best-effort. The tasks route is not present in
 * this worktree (it ships on the tasks branch); a 404/501 here simply yields an
 * empty picker. Any other error is left to React Query's error state.
 */
export function useTaskLinkTargets(enabled: boolean) {
  return useQuery({
    queryKey: ['focus', 'taskTargets'],
    enabled,
    retry: false,
    queryFn: async (): Promise<LinkTarget[]> => {
      try {
        const res = await apiFetch<{ tasks: TaskLite[] }>('/v1/tasks?view=today');
        return res.tasks.map((t) => ({ kind: 'task', id: t.id, label: t.title }));
      } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.status === 501)) return [];
        throw err;
      }
    },
  });
}

const HABIT_EVENTS = ['habit.created', 'habit.updated', 'habit.deleted'];

/**
 * SSE lifecycle for the focus page: keep the habit link picker fresh when
 * another session mutates habits (ids-only events — we refetch the list).
 * Focus records themselves aren't broadcast (no `focus` SSE entity).
 */
export function useFocusHabitEvents(): void {
  const qc = useQueryClient();
  useEffect(() => {
    const conn = connectEvents({ queryClient: qc });
    const unsubs = HABIT_EVENTS.map((type) =>
      conn.subscribe(type, () => void qc.invalidateQueries({ queryKey: ['habits'] })),
    );
    return () => {
      unsubs.forEach((u) => u());
      conn.close();
    };
  }, [qc]);
}
