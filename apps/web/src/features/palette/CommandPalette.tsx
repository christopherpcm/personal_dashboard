/**
 * ⌘K command palette (plan.md §6.8, cmdk): navigation (views/lists/projects/
 * habits/focus/settings), actions (new task / new list) and live task+comment
 * search via /v1/search. Rendered by CommandPaletteProvider.
 */
import { Command } from 'cmdk';
import {
  Calendar,
  CheckCircle2,
  CircleDot,
  Folder,
  Inbox,
  ListPlus,
  ListTodo,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Star,
  Sun,
  Timer,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { Sheet } from '../../components/ui/Sheet';
import { useCreateList, useCreateTask, useLists, useProjects } from '../../data/hooks';
import { useFocusTrap } from '../../lib/a11y/focusTrap';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { useUiStore } from '../../store/uiStore';
import { usePaletteStore } from './paletteStore';
import { useLiveSearch, type SearchTaskHit } from './searchApi';

const NAV: { label: string; to: string; icon: ReactNode; keywords: string }[] = [
  { label: 'Today', to: '/today', icon: <Sun size={15} />, keywords: 'today view' },
  { label: 'Next 7 Days', to: '/next7', icon: <Calendar size={15} />, keywords: 'week next7' },
  { label: 'Inbox', to: '/inbox', icon: <Inbox size={15} />, keywords: 'inbox' },
  {
    label: 'Completed',
    to: '/completed',
    icon: <CheckCircle2 size={15} />,
    keywords: 'done completed',
  },
  { label: 'Trash', to: '/trash', icon: <Trash2 size={15} />, keywords: 'trash deleted' },
  { label: 'Habits', to: '/habits', icon: <Star size={15} />, keywords: 'habit tracker streak' },
  { label: 'Focus', to: '/focus', icon: <Timer size={15} />, keywords: 'pomodoro focus timer' },
  {
    label: 'Settings',
    to: '/settings',
    icon: <Settings size={15} />,
    keywords: 'settings preferences theme',
  },
];

const itemClass =
  'flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-sm text-text aria-selected:bg-selected data-[selected=true]:bg-selected';
const groupHeading = 'px-3 pb-1 pt-2.5 text-[11px] font-medium uppercase tracking-wide text-faint';

export function CommandPalette() {
  const open = usePaletteStore((s) => s.open);
  const close = usePaletteStore((s) => s.closePalette);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const { isPhone } = useBreakpoint();

  const { data: lists } = useLists();
  const { data: projects } = useProjects();
  const createTask = useCreateTask();
  const createList = useCreateList();
  const { data: results, isFetching } = useLiveSearch(query, open);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  // On phone the Sheet primitive owns the focus trap (Esc / scrim close).
  useFocusTrap(containerRef, open && !isPhone, close);

  if (!open) return null;

  const go = (to: string) => {
    close();
    navigate(to);
  };

  const openTask = (t: Pick<SearchTaskHit, 'id' | 'listId' | 'projectId'>) => {
    close();
    if (t.projectId) {
      navigate(`/project/${t.projectId}`);
      return;
    }
    useUiStore.setState({ selectedTaskId: t.id });
    navigate(t.listId ? `/list/${t.listId}` : '/today');
  };

  const q = query.trim();
  const matches = (text: string) => q === '' || text.toLowerCase().includes(q.toLowerCase());

  const panel = (
    <Command
      label="Command palette"
      shouldFilter={false}
      className={
        isPhone
          ? 'overflow-hidden bg-surface'
          : 'overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow)]'
      }
    >
      <div className="flex items-center gap-2.5 border-b border-border px-4">
        <Search size={16} className="shrink-0 text-muted" />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder="Search tasks or type a command…"
          className="h-12 w-full bg-transparent text-[15px] text-text placeholder:text-faint focus:outline-none"
        />
        <kbd className="rounded border border-border px-1.5 py-0.5 text-[10px] text-faint">ESC</kbd>
      </div>

      <Command.List className="max-h-[50vh] overflow-y-auto p-1.5">
        <Command.Empty className="px-3 py-8 text-center text-sm text-faint">
          {isFetching ? 'Searching…' : 'No results.'}
        </Command.Empty>

        {q.length >= 2 && (results?.tasks.length ?? 0) > 0 && (
          <Command.Group>
            <div className={groupHeading}>Tasks</div>
            {results?.tasks.map((t) => (
              <Command.Item
                key={t.id}
                value={`task-${t.id}`}
                onSelect={() => openTask(t)}
                className={itemClass}
              >
                <CircleDot size={15} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
                {t.snippet && (
                  <span className="max-w-[45%] truncate text-xs text-faint">{t.snippet}</span>
                )}
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {q.length >= 2 && (results?.comments.length ?? 0) > 0 && (
          <Command.Group>
            <div className={groupHeading}>Comments</div>
            {results?.comments.map((cm) => (
              <Command.Item
                key={cm.id}
                value={`comment-${cm.id}`}
                onSelect={() => openTask({ id: cm.taskId, listId: null, projectId: null })}
                className={itemClass}
              >
                <MessageSquare size={15} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate">{cm.taskTitle}</span>
                <span className="max-w-[45%] truncate text-xs text-faint">{cm.snippet}</span>
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {q !== '' && (
          <Command.Group>
            <div className={groupHeading}>Actions</div>
            <Command.Item
              value="action-new-task"
              onSelect={() => {
                createTask.mutate({ title: q });
                close();
              }}
              className={itemClass}
            >
              <Plus size={15} className="shrink-0 text-accent" />
              <span>
                New task: <span className="text-muted">“{q}”</span>
              </span>
            </Command.Item>
            <Command.Item
              value="action-new-list"
              onSelect={() => {
                createList.mutate({ name: q });
                close();
              }}
              className={itemClass}
            >
              <ListPlus size={15} className="shrink-0 text-accent" />
              <span>
                New list: <span className="text-muted">“{q}”</span>
              </span>
            </Command.Item>
          </Command.Group>
        )}

        <Command.Group>
          <div className={groupHeading}>Go to</div>
          {NAV.filter((n) => matches(`${n.label} ${n.keywords}`)).map((n) => (
            <Command.Item
              key={n.to}
              value={`nav-${n.to}`}
              onSelect={() => go(n.to)}
              className={itemClass}
            >
              <span className="shrink-0 text-muted">{n.icon}</span>
              {n.label}
            </Command.Item>
          ))}
        </Command.Group>

        {(lists ?? []).filter((l) => matches(l.name)).length > 0 && (
          <Command.Group>
            <div className={groupHeading}>Lists</div>
            {(lists ?? [])
              .filter((l) => matches(l.name))
              .map((l) => (
                <Command.Item
                  key={l.id}
                  value={`list-${l.id}`}
                  onSelect={() => go(`/list/${l.id}`)}
                  className={itemClass}
                >
                  <ListTodo size={15} className="shrink-0 text-muted" />
                  {l.name}
                </Command.Item>
              ))}
          </Command.Group>
        )}

        {(projects ?? []).filter((p) => matches(p.name)).length > 0 && (
          <Command.Group>
            <div className={groupHeading}>Projects</div>
            {(projects ?? [])
              .filter((p) => matches(p.name))
              .map((p) => (
                <Command.Item
                  key={p.id}
                  value={`project-${p.id}`}
                  onSelect={() => go(`/project/${p.id}`)}
                  className={itemClass}
                >
                  <Folder size={15} className="shrink-0 text-muted" />
                  {p.name}
                  <span className="text-xs text-faint">{p.key}</span>
                </Command.Item>
              ))}
          </Command.Group>
        )}
      </Command.List>
    </Command>
  );

  // Phone (plan Task 5.1): same content, rendered as a full-width bottom sheet.
  if (isPhone) {
    return (
      <Sheet open={open} onClose={close} label="Command palette">
        {panel}
      </Sheet>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 pt-[14vh]"
      role="presentation"
    >
      <div ref={containerRef} className="w-[640px] max-w-[calc(100vw-32px)]">
        {panel}
      </div>
    </div>
  );
}
