import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

/**
 * Phone/tablet task-detail frame (plan Task 3.1): the detail panel becomes a
 * focused full-screen view with a back control instead of a narrow side column.
 *
 * Store-driven overlay — deliberately NOT a route (the plan picks the overlay to
 * avoid new routing; `/task/:id` deep links keep flowing through
 * TaskLinkRedirect unchanged). `fixed inset-0` covers the in-flow BottomTabBar,
 * which is what a focused view wants; the NavDrawer/Sheet (z-50) still win.
 *
 * Desktop never renders this — {@link ResponsiveShell}'s desktop branch keeps
 * the in-flow side panel byte-for-byte.
 *
 * The child panel is expected to be rendered with its `fullScreen` prop so its
 * root drops the fixed side-column width/border.
 *
 * Because it is an overlay rather than a route it also owns a synthetic history
 * entry, so the Android/iOS gesture Back closes the detail instead of leaving
 * the app. Both call sites (ResponsiveShell, ProjectPage) get this for free.
 */
export function FullScreenDetail({
  onBack,
  children,
}: {
  onBack: () => void;
  children: ReactNode;
}) {
  // Keep the effect mount-only while still calling the latest callback.
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    // One synthetic entry for the overlay. `popstate` = platform Back → close.
    window.history.pushState({ flowtickDetail: true }, '');
    let poppedByHistory = false;
    const onPop = () => {
      poppedByHistory = true;
      onBackRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Closed by the on-screen Back button (or by clearing the selection):
      // drop the entry we pushed so history stays balanced. Guarded twice —
      // once against a pop that already consumed it, and once against a real
      // navigation having pushed on top of it (then our entry is not current
      // and calling back() would undo the user's navigation).
      if (poppedByHistory) return;
      const state = window.history.state as { flowtickDetail?: boolean } | null;
      if (state?.flowtickDetail === true) window.history.back();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-canvas">
      <div className="flex h-12 shrink-0 items-center border-b border-border bg-surface px-2">
        <button
          onClick={onBack}
          aria-label="Back"
          className="flex items-center gap-1.5 rounded px-2 py-1.5 text-sm text-muted hover:bg-surface-hover hover:text-text"
        >
          <ArrowLeft size={18} className="shrink-0" />
          Back
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
