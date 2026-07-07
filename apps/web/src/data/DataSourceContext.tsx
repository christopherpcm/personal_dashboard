import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';

import { useAuth } from '../auth/AuthContext';
import { ApiDataSource } from './ApiDataSource';
import { MockDataSource } from './MockDataSource';
import type { TaskDataSource } from './TaskDataSource';

const mockSource: TaskDataSource = new MockDataSource();
const apiSource: TaskDataSource = new ApiDataSource();
const DataSourceContext = createContext<TaskDataSource>(mockSource);

/**
 * Picks the live ApiDataSource when signed in with a reachable backend;
 * falls back to the in-memory MockDataSource offline. An explicit `source`
 * prop (tests) overrides both.
 */
export function DataSourceProvider({
  source,
  children,
}: {
  source?: TaskDataSource;
  children: ReactNode;
}) {
  const { status, offline } = useAuth();
  const active = useMemo<TaskDataSource>(() => {
    if (source) return source;
    return status === 'signedIn' && !offline ? apiSource : mockSource;
  }, [source, status, offline]);

  return <DataSourceContext.Provider value={active}>{children}</DataSourceContext.Provider>;
}

export function useDataSource(): TaskDataSource {
  return useContext(DataSourceContext);
}
