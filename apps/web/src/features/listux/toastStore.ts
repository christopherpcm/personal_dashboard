import { create } from 'zustand';

/**
 * Generic toast store for the list-UX bundle (undo affordances) and any future
 * feature that wants a transient bottom-center message. Auto-dismiss timers are
 * owned by the store (not the host component) so toasts survive host remounts
 * — e.g. AppShell re-mounting on a route change keeps a live undo window.
 */

export type ToastTone = 'default' | 'success' | 'danger';

export interface Toast {
  id: string;
  message: string;
  /** Optional undo affordance. Runs on click, after which the toast clears. */
  onUndo?: () => void | Promise<void>;
  undoLabel?: string;
  tone?: ToastTone;
}

/** Extra push-only fields not stored on the toast itself. */
interface PushInput extends Omit<Toast, 'id'> {
  id?: string;
  /** Auto-dismiss after N ms (default 5000). 0 / Infinity = sticky. */
  duration?: number;
}

interface ToastState {
  toasts: Toast[];
  push: (input: PushInput) => string;
  dismiss: (id: string) => void;
  /** Run a toast's undo callback, then remove it. */
  undo: (id: string) => void;
  clear: () => void;
}

const MAX_VISIBLE = 3;
const DEFAULT_DURATION = 5000;

const timers = new Map<string, ReturnType<typeof setTimeout>>();

function clearTimer(id: string) {
  const t = timers.get(id);
  if (t !== undefined) {
    clearTimeout(t);
    timers.delete(id);
  }
}

let counter = 0;

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: ({ id, duration = DEFAULT_DURATION, ...rest }) => {
    const toastId = id ?? `toast-${Date.now()}-${counter++}`;
    set((s) => {
      const next = [...s.toasts.filter((t) => t.id !== toastId), { id: toastId, ...rest }];
      // Cap the stack at MAX_VISIBLE, dropping the oldest (and its timer).
      const overflow = next.length - MAX_VISIBLE;
      if (overflow > 0) {
        for (const stale of next.slice(0, overflow)) clearTimer(stale.id);
        return { toasts: next.slice(overflow) };
      }
      return { toasts: next };
    });
    clearTimer(toastId);
    if (duration > 0 && Number.isFinite(duration)) {
      timers.set(
        toastId,
        setTimeout(() => get().dismiss(toastId), duration),
      );
    }
    return toastId;
  },
  dismiss: (id) => {
    clearTimer(id);
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  undo: (id) => {
    const toast = get().toasts.find((t) => t.id === id);
    clearTimer(id);
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    void toast?.onUndo?.();
  },
  clear: () => {
    for (const id of [...timers.keys()]) clearTimer(id);
    set({ toasts: [] });
  },
}));

/** Imperative push for non-component call sites. */
export function pushToast(input: PushInput): string {
  return useToastStore.getState().push(input);
}
