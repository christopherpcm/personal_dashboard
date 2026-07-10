/**
 * Rail Help button (fix #5). Lightweight popover listing the app's keyboard
 * shortcuts, with a shortcut to open the ⌘K command palette. Accessible via
 * useFocusTrap (Escape / outside-click close, focus restore).
 */
import { Command as CommandIcon, CircleHelp } from 'lucide-react';
import { useRef, useState } from 'react';

import { useFocusTrap } from '../../lib/a11y/focusTrap';
import { usePaletteStore } from '../../features/palette/paletteStore';

const railBtn =
  'flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text';

const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgent);
const mod = isMac ? '⌘' : 'Ctrl';

const SHORTCUTS: { keys: string; label: string }[] = [
  { keys: `${mod} K`, label: 'Search tasks & run commands' },
  { keys: 'Esc', label: 'Close dialogs, menus & panels' },
];

export function HelpRailButton() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const openPalette = usePaletteStore((s) => s.openPalette);
  useFocusTrap(panelRef, open, () => setOpen(false));

  return (
    <div className="relative">
      <button
        title="Help & shortcuts"
        aria-label="Help & shortcuts"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={railBtn}
      >
        <CircleHelp size={19} strokeWidth={2} />
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Keyboard shortcuts"
          className="fixed bottom-3 left-16 z-50 w-64 rounded-lg border border-border bg-surface p-1.5 shadow-[var(--shadow)]"
        >
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-faint">
            Keyboard shortcuts
          </p>
          <ul>
            {SHORTCUTS.map((s) => (
              <li
                key={s.label}
                className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-sm text-text"
              >
                <span className="min-w-0 flex-1">{s.label}</span>
                <kbd className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[11px] text-muted">
                  {s.keys}
                </kbd>
              </li>
            ))}
          </ul>
          <button
            onClick={() => {
              setOpen(false);
              openPalette();
            }}
            className="mt-1 flex w-full items-center gap-2 rounded-md border-t border-border px-2.5 py-2 text-left text-sm text-text hover:bg-surface-hover"
          >
            <CommandIcon size={14} className="shrink-0 text-muted" />
            Open command palette
          </button>
        </div>
      )}
    </div>
  );
}
