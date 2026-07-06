/**
 * TanStack Query hooks for /v1/habits. All keys live under ['habits'] so the
 * SSE handler (and mutations) can invalidate the whole domain at once.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { format } from 'date-fns';

import { apiFetch } from '../../lib/api/client';
import { connectEvents } from '../../lib/sse/events';
import type { Habit, HabitInput, HabitLog, HabitStats } from './types';

/** The client's local calendar date — habits are a local-day concept. */
export function localToday(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

export function useHabits(includeArchived = false) {
  return useQuery({
    queryKey: ['habits', 'list', includeArchived],
    queryFn: () =>
      apiFetch<{ habits: Habit[] }>(
        `/v1/habits${includeArchived ? '?includeArchived=1' : ''}`,
      ).then((r) => r.habits),
  });
}

export function useHabitLogs(from: string, to: string) {
  return useQuery({
    queryKey: ['habits', 'logs', from, to],
    queryFn: () =>
      apiFetch<{ logs: HabitLog[] }>(`/v1/habits/logs?from=${from}&to=${to}`).then(
        (r) => r.logs,
      ),
  });
}

export function useHabitStats(habitId: string | null, today: string) {
  return useQuery({
    queryKey: ['habits', 'stats', habitId, today],
    queryFn: () =>
      apiFetch<{ stats: HabitStats }>(`/v1/habits/${habitId}/stats?today=${today}`).then(
        (r) => r.stats,
      ),
    enabled: habitId !== null,
  });
}

function useInvalidateHabits() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ['habits'] });
}

export function useCreateHabit() {
  const invalidate = useInvalidateHabits();
  return useMutation({
    mutationFn: (input: HabitInput) =>
      apiFetch<{ habit: Habit }>('/v1/habits', { method: 'POST', body: input }),
    onSuccess: invalidate,
  });
}

export function useUpdateHabit() {
  const invalidate = useInvalidateHabits();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<HabitInput> }) =>
      apiFetch<{ habit: Habit }>(`/v1/habits/${id}`, { method: 'PATCH', body: patch }),
    onSuccess: invalidate,
  });
}

export function useSetHabitArchived() {
  const invalidate = useInvalidateHabits();
  return useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      apiFetch<{ habit: Habit }>(`/v1/habits/${id}/${archived ? 'archive' : 'restore'}`, {
        method: 'POST',
      }),
    onSuccess: invalidate,
  });
}

export function useDeleteHabit() {
  const invalidate = useInvalidateHabits();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/v1/habits/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
}

export function useCheckin() {
  const invalidate = useInvalidateHabits();
  return useMutation({
    mutationFn: (input: { habitId: string; date: string; value: number; note?: string }) =>
      apiFetch<{ log: HabitLog | null; removed: boolean }>(
        `/v1/habits/${input.habitId}/checkin`,
        {
          method: 'POST',
          body: { date: input.date, value: input.value, note: input.note },
        },
      ),
    onSuccess: invalidate,
  });
}

const HABIT_EVENTS = ['habit.created', 'habit.updated', 'habit.deleted'];

/**
 * SSE lifecycle for pages outside the AppShell: open a stream and invalidate
 * habit queries whenever another session mutates habits (ids-only events —
 * we simply refetch).
 */
export function useHabitEvents(): void {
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
