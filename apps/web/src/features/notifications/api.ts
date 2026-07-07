/**
 * Typed API layer for notifications + reminders (Phase 7), built on the
 * shared apiFetch client (relative paths, auth + workspace headers injected).
 */
import { apiFetch } from '../../lib/api/client';

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export interface AppNotification {
  id: string;
  type: string; // mention | task.assigned | reminder | digest
  payload: {
    taskId?: string;
    listId?: string | null;
    projectId?: string | null;
    commentId?: string;
    title?: string;
    dueToday?: number;
    overdue?: number;
    [key: string]: unknown;
  };
  readAt: string | null;
  createdAt: string;
  actor: { id: string; displayName: string | null; email: string } | null;
}

export interface NotificationsResponse {
  notifications: AppNotification[];
  unreadCount: number;
}

export function listNotifications(opts: { unread?: boolean; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (opts.unread) params.set('unread', '1');
  if (opts.limit) params.set('limit', String(opts.limit));
  const qs = params.toString();
  return apiFetch<NotificationsResponse>(`/v1/notifications${qs ? `?${qs}` : ''}`);
}

export function markNotificationRead(id: string) {
  return apiFetch<{ notification: { id: string; readAt: string } }>(
    `/v1/notifications/${id}/read`,
    { method: 'POST' },
  );
}

export function markAllNotificationsRead() {
  return apiFetch<{ updated: number }>('/v1/notifications/read-all', { method: 'POST' });
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

export interface Reminder {
  id: string;
  taskId: string;
  remindAt: string;
  channel: 'inapp' | 'push';
  offsetMinutes: number | null;
  dispatchedAt: string | null;
}

export function listReminders(taskId: string) {
  return apiFetch<{ reminders: Reminder[] }>(`/v1/tasks/${taskId}/reminders`).then(
    (r) => r.reminders,
  );
}

export function createReminder(
  taskId: string,
  input: { remindAt?: string; minutesBefore?: number; channel?: 'inapp' | 'push' },
) {
  return apiFetch<{ reminder: Reminder }>(`/v1/tasks/${taskId}/reminders`, {
    method: 'POST',
    body: input,
  }).then((r) => r.reminder);
}

export function deleteReminder(id: string) {
  return apiFetch<void>(`/v1/reminders/${id}`, { method: 'DELETE' });
}
