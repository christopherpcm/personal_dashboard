/**
 * Reusable modal sheet primitive (plan Phase 2, Task 2.3). A fixed overlay with
 * a scrim and a rounded, scrollable panel anchored to one edge (bottom by
 * default). Focus is trapped via the existing `useFocusTrap`, which also closes
 * on Esc and outside (scrim) clicks; the scrim also closes on tap. Safe-area
 * padding is applied to the anchored edge. Used by the BottomTabBar "More" menu
 * and (Phase 5) mobile popovers.
 */
import { useRef } from 'react';
import type { ReactNode } from 'react';

import { useFocusTrap } from '../../lib/a11y/focusTrap';

type SheetSide = 'bottom' | 'top' | 'left' | 'right';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  side?: SheetSide;
  /** Accessible label for the dialog. */
  label?: string;
}

const PANEL_BY_SIDE: Record<SheetSide, string> = {
  bottom:
    'inset-x-0 bottom-0 max-h-[90dvh] rounded-t-2xl border-t pb-[env(safe-area-inset-bottom)]',
  top: 'inset-x-0 top-0 max-h-[90dvh] rounded-b-2xl border-b pt-[env(safe-area-inset-top)]',
  left: 'inset-y-0 left-0 max-w-[90vw] rounded-r-2xl border-r',
  right: 'inset-y-0 right-0 max-w-[90vw] rounded-l-2xl border-l',
};

export function Sheet({ open, onClose, children, side = 'bottom', label }: SheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  // Esc + outside (scrim) click close, Tab cycles inside, focus restores.
  useFocusTrap(panelRef, open, onClose);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label ?? 'Sheet'}
        className={`absolute overflow-y-auto border-border bg-surface shadow-[var(--shadow)] ${PANEL_BY_SIDE[side]}`}
      >
        {children}
      </div>
    </div>
  );
}
