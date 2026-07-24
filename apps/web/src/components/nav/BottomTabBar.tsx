/**
 * Phone-only fixed bottom tab bar (plan Phase 2, Task 2.1). Five destinations —
 * Today / Calendar / Projects / My Work / More — with the active tab derived
 * from the current route. "More" opens a bottom sheet linking the secondary
 * destinations (Habits / Focus / Stats / Settings). Icons match the ones
 * IconRail / Sidebar use for these destinations. Renders only on the phone tier
 * (mounted by ResponsiveShell); desktop is untouched.
 */
import {
  BarChart3,
  Briefcase,
  CalendarDays,
  Check,
  FolderKanban,
  Medal,
  MoreHorizontal,
  Settings,
  Timer,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { Sheet } from '../ui/Sheet';

interface TabItem {
  id: string;
  icon: LucideIcon;
  label: string;
  to: string;
  /** Extra matcher (besides exact `to`) that marks this tab active. */
  match?: (pathname: string) => boolean;
}

const TABS: TabItem[] = [
  { id: 'today', icon: Check, label: 'Today', to: '/today' },
  { id: 'calendar', icon: CalendarDays, label: 'Calendar', to: '/calendar' },
  {
    id: 'projects',
    icon: FolderKanban,
    label: 'Projects',
    to: '/projects',
    match: (p) => p === '/projects' || p.startsWith('/project/'),
  },
  { id: 'mywork', icon: Briefcase, label: 'My Work', to: '/mywork' },
];

const MORE_ITEMS: { id: string; icon: LucideIcon; label: string; to: string }[] = [
  { id: 'habits', icon: Medal, label: 'Habits', to: '/habits' },
  { id: 'focus', icon: Timer, label: 'Focus', to: '/focus' },
  { id: 'stats', icon: BarChart3, label: 'Stats', to: '/stats' },
  { id: 'settings', icon: Settings, label: 'Settings', to: '/settings' },
];

const MORE_PATHS = MORE_ITEMS.map((i) => i.to);

function TabButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={`flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 ${
        active ? 'text-accent' : 'text-muted'
      }`}
    >
      <Icon size={20} strokeWidth={active ? 2.5 : 2} />
      <span className="text-[10px] font-medium leading-none">{label}</span>
    </button>
  );
}

/** Phone bottom tab bar — mounted by ResponsiveShell on the phone tier only. */
export function BottomTabBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);

  const moreActive = MORE_PATHS.includes(pathname);

  const go = (to: string) => {
    setMoreOpen(false);
    navigate(to);
  };

  return (
    <>
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} label="More">
        <div className="py-1">
          {MORE_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.to;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => go(item.to)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[44px] w-full items-center gap-3 px-5 text-left text-sm ${
                  active ? 'bg-selected text-text' : 'text-text hover:bg-surface-hover'
                }`}
              >
                <Icon size={18} className="shrink-0 text-muted" />
                {item.label}
              </button>
            );
          })}
        </div>
      </Sheet>

      <nav className="flex shrink-0 items-stretch border-t border-border bg-sidebar pb-[env(safe-area-inset-bottom)]">
        {TABS.map((tab) => {
          const active = tab.match ? tab.match(pathname) : pathname === tab.to;
          return (
            <TabButton
              key={tab.id}
              icon={tab.icon}
              label={tab.label}
              active={active}
              onClick={() => go(tab.to)}
            />
          );
        })}
        <TabButton
          icon={MoreHorizontal}
          label="More"
          active={moreActive || moreOpen}
          onClick={() => setMoreOpen(true)}
        />
      </nav>
    </>
  );
}
