/**
 * Rail bell + notifications popover (plan.md §6.5): live unread badge (SSE
 * invalidates the query), rows for mention/assignment/reminder/digest with
 * click-through navigation, mark-read + read-all. Focus-trapped popover.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, Bell, CalendarClock, Check, Settings, Sun, UserPlus } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { Sheet } from '../../components/ui/Sheet';
import { useFocusTrap } from '../../lib/a11y/focusTrap';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { useUiStore } from '../../store/uiStore';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type AppNotification,
} from './api';

function typeIcon(type: string): ReactNode {
  if (type === 'mention') return <AtSign size={14} className="text-accent" />;
  if (type === 'task.assigned') return <UserPlus size={14} className="text-success" />;
  if (type === 'reminder') return <CalendarClock size={14} className="text-warning" />;
  if (type === 'digest') return <Sun size={14} className="text-accent" />;
  return <Bell size={14} className="text-muted" />;
}

function describe(n: AppNotification): string {
  const who = n.actor?.displayName || n.actor?.email || 'Someone';
  const title = n.payload.title ? `“${n.payload.title}”` : 'a task';
  switch (n.type) {
    case 'mention':
      return `${who} mentioned you on ${title}`;
    case 'task.assigned':
      return `${who} assigned ${title} to you`;
    case 'reminder':
      return `Reminder: ${n.payload.title ?? 'task due'}`;
    case 'digest':
      return `Plan your day — ${n.payload.dueToday ?? 0} due today, ${n.payload.overdue ?? 0} overdue`;
    default:
      return n.type;
  }
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { isPhone } = useBreakpoint();

  const { data } = useQuery({
    queryKey: ['notifications', 'panel'],
    queryFn: () => listNotifications({ limit: 30 }),
    refetchInterval: 60_000, // belt-and-braces beside SSE invalidation
  });
  const unread = data?.unreadCount ?? 0;

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['notifications'] });
  const markRead = useMutation({ mutationFn: markNotificationRead, onSuccess: invalidate });
  const readAll = useMutation({ mutationFn: markAllNotificationsRead, onSuccess: invalidate });

  // On phone the Sheet primitive owns the focus trap (Esc / scrim close).
  useFocusTrap(panelRef, open && !isPhone, () => setOpen(false));

  const openNotification = (n: AppNotification) => {
    if (!n.readAt) markRead.mutate(n.id);
    setOpen(false);
    if (n.payload.projectId) {
      navigate(`/project/${n.payload.projectId}`);
    } else if (n.payload.listId && n.payload.taskId) {
      useUiStore.setState({ selectedTaskId: n.payload.taskId });
      navigate(`/list/${n.payload.listId}`);
    } else if (n.payload.taskId) {
      useUiStore.setState({ selectedTaskId: n.payload.taskId });
      navigate('/today');
    } else {
      navigate('/today');
    }
  };

  // Panel body — shared verbatim by the desktop popover and the phone sheet.
  const content = (
    <>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <span className="text-sm font-medium text-text">Notifications</span>
        <div className="flex items-center gap-3">
          {unread > 0 && (
            <button
              onClick={() => readAll.mutate()}
              className="flex items-center gap-1 text-xs text-accent hover:underline"
            >
              <Check size={12} /> Mark all read
            </button>
          )}
          <button
            aria-label="Open settings"
            title="Settings"
            onClick={() => {
              setOpen(false);
              navigate('/settings');
            }}
            className="text-muted hover:text-text"
          >
            <Settings size={14} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {(data?.notifications ?? []).length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-faint">You&apos;re all caught up.</p>
        )}
        <ul>
          {(data?.notifications ?? []).map((n) => (
            <li key={n.id}>
              <button
                onClick={() => openNotification(n)}
                className={`flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-hover ${
                  n.readAt ? 'opacity-60' : ''
                }`}
              >
                <span className="mt-0.5 shrink-0">{typeIcon(n.type)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-text">{describe(n)}</span>
                  <span className="text-xs text-faint">{timeAgo(n.createdAt)} ago</span>
                </span>
                {!n.readAt && (
                  <span
                    aria-hidden
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                  />
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );

  return (
    <div className="relative">
      <button
        title="Notifications"
        aria-label={unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="relative flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text"
      >
        <Bell size={19} strokeWidth={2} />
        {unread > 0 && (
          <span
            aria-hidden
            className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-overdue px-1 text-[10px] font-semibold leading-none text-white"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open &&
        (isPhone ? (
          // Phone (plan Task 5.1): same content as a full-width bottom sheet.
          <Sheet open onClose={() => setOpen(false)} label="Notifications">
            <div className="flex max-h-[80dvh] flex-col">{content}</div>
          </Sheet>
        ) : (
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Notifications"
            className="fixed bottom-3 left-16 z-50 flex max-h-[70vh] w-[360px] flex-col rounded-lg border border-border bg-surface shadow-[var(--shadow)]"
          >
            {content}
          </div>
        ))}
    </div>
  );
}
