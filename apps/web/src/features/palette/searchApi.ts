/** Typed client for GET /v1/search (plan.md §6.8) + a debounced hook. */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { apiFetch } from '../../lib/api/client';

export interface SearchTaskHit {
  id: string;
  title: string;
  snippet: string | null;
  listId: string | null;
  projectId: string | null;
  status: string;
}

export interface SearchCommentHit {
  id: string;
  taskId: string;
  taskTitle: string;
  snippet: string;
}

export interface SearchResults {
  tasks: SearchTaskHit[];
  comments: SearchCommentHit[];
}

export function searchAll(q: string, limit = 20): Promise<SearchResults> {
  return apiFetch<SearchResults>(`/v1/search?q=${encodeURIComponent(q)}&limit=${limit}`);
}

export function useDebounced<T>(value: T, ms = 200): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** Live search once the query is 2+ chars (debounced). */
export function useLiveSearch(query: string, enabled = true) {
  const q = useDebounced(query.trim());
  return useQuery({
    queryKey: ['search', q],
    queryFn: () => searchAll(q),
    enabled: enabled && q.length >= 2,
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  });
}
