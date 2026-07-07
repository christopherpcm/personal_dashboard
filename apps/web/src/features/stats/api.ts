/**
 * TanStack Query hooks for the Phase 6 stats endpoints. Same conventions as
 * the projects feature: relative /v1 paths through apiFetch, workspace header
 * injected, targeted invalidation on refresh.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '../../lib/api/client';
import type { PersonalStats, ProjectKpis } from './types';

/** Minutes EAST of UTC so day buckets align with the client's midnight. */
function tzOffsetMinutes(): number {
  return -new Date().getTimezoneOffset();
}

export const statsKeys = {
  personal: (days: number) => ['stats', 'personal', days] as const,
  kpis: (projectId: string, sprintId?: string, range?: string) =>
    ['stats', 'kpis', projectId, sprintId ?? 'active', range ?? 'sprint'] as const,
  allKpis: (projectId: string) => ['stats', 'kpis', projectId] as const,
};

/** Personal dashboard stats over the trailing `days` local days. */
export function usePersonalStats(days: number) {
  return useQuery({
    queryKey: statsKeys.personal(days),
    queryFn: () => {
      const to = new Date();
      const from = new Date(to.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
      from.setHours(0, 0, 0, 0);
      const params = new URLSearchParams({
        from: from.toISOString(),
        to: to.toISOString(),
        tzOffsetMinutes: String(tzOffsetMinutes()),
      });
      return apiFetch<{ stats: PersonalStats }>(`/v1/stats/personal?${params}`).then(
        (r) => r.stats,
      );
    },
  });
}

export interface KpiRange {
  /** undefined = let the API default to the sprint window / trailing 28d. */
  from?: string;
  to?: string;
  /** cache-key label for the selected preset. */
  label: string;
}

export function useProjectKpis(projectId: string, sprintId: string | undefined, range: KpiRange) {
  return useQuery({
    queryKey: statsKeys.kpis(projectId, sprintId, range.label),
    queryFn: () => {
      const params = new URLSearchParams({ tzOffsetMinutes: String(tzOffsetMinutes()) });
      if (sprintId) params.set('sprint', sprintId);
      if (range.from) params.set('from', range.from);
      if (range.to) params.set('to', range.to);
      return apiFetch<{ kpis: ProjectKpis }>(`/v1/projects/${projectId}/kpis?${params}`).then(
        (r) => r.kpis,
      );
    },
  });
}

/** POST /v1/stats/refresh — on-demand rollup recompute for this workspace. */
export function useRefreshStats() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<{ refreshed: boolean; written: number }>('/v1/stats/refresh', {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['stats'] }),
  });
}
