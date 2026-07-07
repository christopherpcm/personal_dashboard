import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import { App } from './App';
import { AuthContextProvider } from './auth/AuthContext';
import { DataSourceProvider } from './data/DataSourceContext';
import { CommandPaletteProvider } from './features/palette/CommandPaletteProvider';
import { PrefsAndLockGate } from './features/settings/PrefsAndLockGate';
import { registerServiceWorker } from './features/settings/pushClient';
import './index.css';

registerServiceWorker();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthContextProvider>
          <DataSourceProvider>
            <PrefsAndLockGate>
              <CommandPaletteProvider>
                <App />
              </CommandPaletteProvider>
            </PrefsAndLockGate>
          </DataSourceProvider>
        </AuthContextProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
