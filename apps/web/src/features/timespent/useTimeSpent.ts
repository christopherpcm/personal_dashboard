import { useQuery } from '@tanstack/react-query';

import { apiFetch } from '../../lib/api/client';

export interface TimeSpent {
  totalSec: number;
  sessions: number;
}

/** Caller's own focused time on a task (GET /v1/tasks/:id/time-spent). */
export function useTimeSpent(taskId: string | null) {
  return useQuery({
    queryKey: ['timeSpent', taskId],
    queryFn: async () => {
      const res = await apiFetch<{ timeSpent: TimeSpent }>(`/v1/tasks/${taskId}/time-spent`);
      return res.timeSpent;
    },
    enabled: !!taskId,
  });
}

/** "2h 15m" / "45m" from a second count. */
export function formatFocusDuration(totalSec: number): string {
  const mins = Math.round(totalSec / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}
