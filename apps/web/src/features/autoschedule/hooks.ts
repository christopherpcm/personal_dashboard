/**
 * React-Query bindings for auto-scheduling. The prefs query fails CLOSED: any
 * error (offline, disabled server, 4xx) surfaces as "not enabled", so the UI
 * shows nothing unless the feature is explicitly on.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  applySchedule,
  clearSchedule,
  getAutoSchedulePrefs,
  previewSchedule,
  updateAutoSchedulePrefs,
} from './api';
import type { AutoSchedulePrefs } from './types';

const PREFS_KEY = ['autoSchedulePrefs'] as const;

export function useAutoSchedulePrefs() {
  return useQuery({
    queryKey: PREFS_KEY,
    queryFn: getAutoSchedulePrefs,
    retry: false,
    staleTime: 30_000,
  });
}

/** True only when the server flag is on (undefined/loading/error → false). */
export function useAutoScheduleEnabled(): boolean {
  const { data } = useAutoSchedulePrefs();
  return data?.enabled === true;
}

export function useUpdateAutoSchedulePrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (prefs: AutoSchedulePrefs) => updateAutoSchedulePrefs(prefs),
    onSuccess: (next) => {
      qc.setQueryData(PREFS_KEY, next);
    },
  });
}

function useInvalidateTasks() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['tasks'] });
    void qc.invalidateQueries({ queryKey: ['task'] });
    void qc.invalidateQueries({ queryKey: ['sidebarCounts'] });
  };
}

export function usePreviewSchedule() {
  return useMutation({ mutationFn: (horizonDays: number) => previewSchedule(horizonDays) });
}

export function useApplySchedule() {
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: ({ horizonDays, proposalHash }: { horizonDays: number; proposalHash: string }) =>
      applySchedule(horizonDays, proposalHash),
    onSuccess: invalidate,
  });
}

export function useClearSchedule() {
  const invalidate = useInvalidateTasks();
  return useMutation({ mutationFn: () => clearSchedule(), onSuccess: invalidate });
}
