import { Navigate, Route, Routes } from 'react-router-dom';

import { AuthCallbackPage } from './auth/AuthCallbackPage';
import { useAuth } from './auth/AuthContext';
import { CreateWorkspaceCard } from './auth/CreateWorkspaceCard';
import { LoginPage } from './auth/LoginPage';
import { AppShell } from './components/layout/AppShell';
import { CalendarPage } from './features/calendar/CalendarPage';
import { FocusPage } from './features/focus/FocusPage';
import { HabitsPage } from './features/habits/HabitsPage';
import { MyWorkPage } from './features/mywork/MyWorkPage';
import { ProjectPage } from './features/projects/components/ProjectPage';
import { ProjectsOverviewPage } from './features/projects/components/ProjectsOverviewPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { StatsPage } from './features/stats/StatsPage';
import { TaskLinkRedirect } from './features/tasklinks/TaskLinkRedirect';

export function App() {
  const { status, needsWorkspace } = useAuth();

  if (status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center bg-canvas">
        <p className="text-sm text-faint">Loading…</p>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      {status === 'signedOut' ? (
        <Route path="*" element={<LoginPage />} />
      ) : needsWorkspace ? (
        <Route path="*" element={<CreateWorkspaceCard />} />
      ) : (
        <>
          <Route path="/" element={<Navigate to="/today" replace />} />
          <Route path="/today" element={<AppShell viewKind="today" />} />
          <Route path="/next7" element={<AppShell viewKind="next7" />} />
          <Route path="/inbox" element={<AppShell viewKind="inbox" />} />
          <Route path="/mywork" element={<MyWorkPage />} />
          <Route path="/task/:id" element={<TaskLinkRedirect />} />
          <Route path="/list/:listId" element={<AppShell viewKind="list" />} />
          <Route path="/tag/:tagId" element={<AppShell viewKind="tag" />} />
          <Route path="/filter/:filterId" element={<AppShell viewKind="filter" />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/projects" element={<ProjectsOverviewPage />} />
          <Route path="/project/:projectId" element={<ProjectPage />} />
          <Route path="/completed" element={<AppShell viewKind="completed" />} />
          <Route path="/trash" element={<AppShell viewKind="trash" />} />
          <Route path="/habits" element={<HabitsPage />} />
          <Route path="/focus" element={<FocusPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/today" replace />} />
        </>
      )}
    </Routes>
  );
}
