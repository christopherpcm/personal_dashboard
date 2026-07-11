import { X } from 'lucide-react';

import { useToastStore } from './toastStore';

/**
 * Bottom-center toast stack (plan.md §10 surface). Purely presentational — all
 * lifecycle/timers live in the toast store, so this can be mounted once in the
 * shell and safely re-mount without dropping in-flight toasts.
 */
export function ToastHost() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  const undo = useToastStore((s) => s.undo);

  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex flex-col items-center gap-2 px-4"
      role="region"
      aria-label="Notifications"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          style={{ animation: 'slidein 140ms ease-out' }}
          className="pointer-events-auto flex min-w-[240px] max-w-[92vw] items-center gap-3 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm text-text shadow-popover"
        >
          <span className="min-w-0 flex-1 truncate">{t.message}</span>
          {t.onUndo && (
            <button
              onClick={() => undo(t.id)}
              className="shrink-0 font-medium text-accent hover:text-accent-hover"
            >
              {t.undoLabel ?? 'Undo'}
            </button>
          )}
          <button
            aria-label="Dismiss"
            onClick={() => dismiss(t.id)}
            className="shrink-0 text-muted transition-colors hover:text-text"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
