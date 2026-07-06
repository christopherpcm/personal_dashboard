import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';

import { MockDataSource } from './MockDataSource';
import type { TaskDataSource } from './TaskDataSource';

const defaultSource: TaskDataSource = new MockDataSource();
const DataSourceContext = createContext<TaskDataSource>(defaultSource);

/** Wave 1: pass an ApiDataSource here; nothing else changes. */
export function DataSourceProvider({
  source,
  children,
}: {
  source?: TaskDataSource;
  children: ReactNode;
}) {
  return (
    <DataSourceContext.Provider value={source ?? defaultSource}>
      {children}
    </DataSourceContext.Provider>
  );
}

export function useDataSource(): TaskDataSource {
  return useContext(DataSourceContext);
}
