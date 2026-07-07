import {
  CalendarDays,
  Check,
  CircleHelp,
  Clock,
  Medal,
  RefreshCw,
  Timer,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../../auth/AuthContext';
import { NotificationsBell } from '../../features/notifications/NotificationsBell';
import { SearchRailButton } from '../../features/palette/SearchRailButton';

interface RailItem {
  id: string;
  icon: LucideIcon;
  label: string;
  /** Route this rail icon navigates to (omitted = not yet wired). */
  to?: string;
}

const TOP_ITEMS: RailItem[] = [
  { id: 'tasks', icon: Check, label: 'Tasks', to: '/today' },
  { id: 'calendar', icon: CalendarDays, label: 'Calendar' },
  { id: 'pomodoro', icon: Timer, label: 'Pomodoro', to: '/focus' },
  { id: 'habit', icon: Clock, label: 'Habit' },
  { id: 'habit-tracker', icon: Medal, label: 'Habit Tracker', to: '/habits' },
];

const BOTTOM_ITEMS: RailItem[] = [
  { id: 'sync', icon: RefreshCw, label: 'Sync' },
  { id: 'help', icon: CircleHelp, label: 'Help' },
];

function RailButton({ item, active }: { item: RailItem; active: boolean }) {
  const Icon = item.icon;
  const navigate = useNavigate();
  return (
    <button
      title={item.label}
      aria-label={item.label}
      onClick={item.to ? () => navigate(item.to as string) : undefined}
      className={
        active
          ? 'flex h-9 w-9 items-center justify-center rounded-lg bg-white text-[#1B1B1B]'
          : 'flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text'
      }
    >
      <Icon size={active ? 20 : 19} strokeWidth={active ? 3 : 2} />
    </button>
  );
}

/** Zone 1 — far-left icon rail (~56px, darkest surface). */
export function IconRail() {
  const { session, logout } = useAuth();
  const { pathname } = useLocation();
  const initial = (session?.profile.displayName?.[0] ?? 'U').toUpperCase();

  const activeId =
    pathname === '/focus'
      ? 'pomodoro'
      : pathname === '/habits'
        ? 'habit-tracker'
        : 'tasks'; // all task/list/project views live under the Tasks icon

  return (
    <nav className="flex h-full w-14 shrink-0 flex-col items-center bg-rail py-3">
      <button
        title={`${session?.profile.displayName ?? 'User'} — click to sign out`}
        onClick={() => void logout()}
        className="mb-5 flex h-9 w-9 items-center justify-center rounded-lg bg-[#8D6E63] text-sm font-semibold text-white"
      >
        {initial}
      </button>

      <div className="flex flex-col items-center gap-3">
        {TOP_ITEMS.map((item) => (
          <RailButton key={item.id} item={item} active={item.id === activeId} />
        ))}
        <SearchRailButton />
      </div>

      <div className="mt-auto flex flex-col items-center gap-3">
        <NotificationsBell />
        {BOTTOM_ITEMS.map((item) => (
          <RailButton key={item.id} item={item} active={false} />
        ))}
      </div>
    </nav>
  );
}
