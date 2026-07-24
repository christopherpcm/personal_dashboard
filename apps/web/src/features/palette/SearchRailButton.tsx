/**
 * Rail Search icon + simple results dropdown (plan.md §6.8 "palette-first,
 * plus a simple results dropdown from the rail Search icon"). Footer hint
 * points at ⌘K for the full palette.
 */
import { Command as CommandIcon, MessageSquare, Search } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useFocusTrap } from '../../lib/a11y/focusTrap';
import { useUiStore } from '../../store/uiStore';
import { usePaletteStore } from './paletteStore';
import { useLiveSearch } from './searchApi';

export function SearchRailButton() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const openPalette = usePaletteStore((s) => s.openPalette);

  const { data: results, isFetching } = useLiveSearch(query, open);

  useFocusTrap(panelRef, open, () => setOpen(false));

  const openTask = (t: { id: string; listId?: string | null; projectId?: string | null }) => {
    setOpen(false);
    setQuery('');
    if (t.projectId) {
      navigate(`/project/${t.projectId}`);
      return;
    }
    useUiStore.setState({ selectedTaskId: t.id });
    navigate(t.listId ? `/list/${t.listId}` : '/today');
  };

  return (
    <div className="relative">
      <button
        title="Search"
        aria-label="Search"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text"
      >
        <Search size={19} strokeWidth={2} />
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Search"
          // Phone: no icon rail to anchor to and 340px would overflow a 375px
          // viewport, so the dropdown spans the width under the mobile header.
          // sm+ (tablet/desktop) keeps the rail-anchored panel unchanged.
          className="fixed inset-x-2 top-14 z-50 flex max-h-[60dvh] flex-col rounded-lg border border-border bg-surface shadow-[var(--shadow)] sm:inset-x-auto sm:left-16 sm:top-16 sm:max-h-[60vh] sm:w-[340px]"
        >
          <div className="flex items-center gap-2 border-b border-border px-3.5">
            <Search size={14} className="shrink-0 text-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tasks and comments…"
              aria-label="Search query"
              className="h-10 w-full bg-transparent text-sm text-text placeholder:text-faint focus:outline-none"
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {query.trim().length < 2 ? (
              <p className="px-4 py-6 text-center text-xs text-faint">
                Type at least 2 characters.
              </p>
            ) : (results?.tasks.length ?? 0) === 0 && (results?.comments.length ?? 0) === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-faint">
                {isFetching ? 'Searching…' : 'No matches.'}
              </p>
            ) : (
              <ul>
                {results?.tasks.map((t) => (
                  <li key={t.id}>
                    <button
                      onClick={() => openTask(t)}
                      className="flex w-full flex-col gap-0.5 px-4 py-2 text-left hover:bg-surface-hover"
                    >
                      <span className="truncate text-[13px] text-text">{t.title}</span>
                      {t.snippet && (
                        <span className="truncate text-xs text-faint">{t.snippet}</span>
                      )}
                    </button>
                  </li>
                ))}
                {results?.comments.map((cm) => (
                  <li key={cm.id}>
                    <button
                      onClick={() => openTask({ id: cm.taskId })}
                      className="flex w-full items-start gap-2 px-4 py-2 text-left hover:bg-surface-hover"
                    >
                      <MessageSquare size={13} className="mt-0.5 shrink-0 text-muted" />
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] text-text">{cm.taskTitle}</span>
                        <span className="block truncate text-xs text-faint">{cm.snippet}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <button
            onClick={() => {
              setOpen(false);
              openPalette();
            }}
            className="flex h-9 shrink-0 items-center justify-center gap-1.5 border-t border-border text-xs text-muted hover:text-text"
          >
            <CommandIcon size={12} /> Open command palette (Ctrl+K)
          </button>
        </div>
      )}
    </div>
  );
}
