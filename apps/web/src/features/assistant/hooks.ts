import { useQuery } from '@tanstack/react-query';
import { getAssistantStatus } from './api';

/** Only fetched while the panel is open — status doesn't change at runtime. */
export function useAssistantStatus(enabled: boolean) {
  return useQuery({
    queryKey: ['assistant', 'status'],
    queryFn: getAssistantStatus,
    enabled,
  });
}
