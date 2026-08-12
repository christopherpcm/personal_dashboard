import { CalendarDays, Check, FolderKanban, Medal, Timer } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';

import { AssistantPanel } from '../../features/assistant/AssistantPanel';
import { NotificationsBell } from '../../features/notifications/NotificationsBell';
import { SearchRailButton } from '../../features/palette/SearchRailButton';
import { ProfileMenu } from '../../features/profile/ProfileMenu';
import { HelpRailButton } from './HelpRailButton';
import { SyncRailButton } from './SyncRailButton';
import { ThemeToggleRailButton } from './ThemeToggleRailButton';

interface RailItem {
  id: string;
  icon: LucideIcon;
  label: string;
  /** Route this rail icon navigates to (omitted = not yet wired). */
  to?: string;
}

const TOP_ITEMS: RailItem[] = [
  { id: 'tasks', icon: Check, label: 'Tasks', to: '/today' },
  { id: 'projects', icon: FolderKanban, label: 'Projects', to: '/projects' },
  { id: 'calendar', icon: CalendarDays, label: 'Calendar', to: '/calendar' },
  { id: 'pomodoro', icon: Timer, label: 'Pomodoro', to: '/focus' },
  { id: 'habit-tracker', icon: Medal, label: 'Habit Tracker', to: '/habits' },
];

function RailButton({ item, active }: { item: RailItem; active: boolean }) {
  const Icon = item.icon;
  const navigate = useNavigate();
  return (
    <button
      title={item.label}
      aria-label={item.label}
      aria-current={active ? 'page' : undefined}
      onClick={item.to ? () => navigate(item.to as string) : undefined}
      className={
        active
          ? 'flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-white'
          : 'flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text'
      }
    >
      <Icon size={active ? 20 : 19} strokeWidth={active ? 3 : 2} />
    </button>
  );
}

/** Zone 1 — far-left icon rail (~56px, darkest surface). */
export function IconRail() {
  const { pathname } = useLocation();

  const activeId =
    pathname === '/projects' || pathname.startsWith('/project/')
      ? 'projects'
      : pathname === '/calendar'
        ? 'calendar'
        : pathname === '/focus'
          ? 'pomodoro'
          : pathname === '/habits'
            ? 'habit-tracker'
            : 'tasks'; // task/list/tag/filter views live under the Tasks icon

  return (
    <nav className="flex h-full w-14 shrink-0 flex-col items-center bg-rail py-3">
      <ProfileMenu />

      <div className="flex flex-col items-center gap-3">
        {TOP_ITEMS.map((item) => (
          <RailButton key={item.id} item={item} active={item.id === activeId} />
        ))}
        <SearchRailButton />
      </div>

      <div className="mt-auto flex flex-col items-center gap-3">
        <NotificationsBell />
        <AssistantPanel />
        <ThemeToggleRailButton />
        <SyncRailButton />
        <HelpRailButton />
      </div>
    </nav>
  );
}
