import { CalendarDays, Flag, Hash, List as ListIcon, Plus, X } from 'lucide-react';
import { format, startOfDay } from 'date-fns';
import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

import { useDataSource } from '../../data/DataSourceContext';
import { useCreateTask, useLists, useTags } from '../../data/hooks';
import { TemplatePicker } from '../../features/templates/TemplatePicker';
import { DatePickerPopover } from '../../features/views/DatePickerPopover';
import { parseQuickAdd } from '../../lib/quickadd/parse';
import type { QuickAddToken } from '../../lib/quickadd/parse';
import { allDayInstant } from '../../lib/dates';

const TOKEN_ICON: Record<QuickAddToken['type'], ReactNode> = {
  date: <CalendarDays size={12} />,
  priority: <Flag size={12} />,
  tag: <Hash size={12} />,
  list: <ListIcon size={12} />,
};

/**
 * Quick-add bar with natural-language parsing (plan.md §6.1):
 * chrono-node dates ("tomorrow 9am"), !priority, #tag, ~list. Parsed tokens
 * are highlighted inline; each chip's × reverts that token back into plain
 * title text. Enter creates the task through the active data source.
 */
export function QuickAdd({
  targetListId,
  targetListName,
  defaultTagIds = [],
  defaultDueToday = false,
}: {
  targetListId: string;
  targetListName: string;
  defaultTagIds?: string[];
  /** Date-scoped views (Today/Next 7): an undated quick-add defaults to due
      today (all-day) so the new task stays visible where it was created. */
  defaultDueToday?: boolean;
}) {
  const [text, setText] = useState('');
  const [ignoredIds, setIgnoredIds] = useState<ReadonlySet<string>>(new Set());
  const [focused, setFocused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  /** Explicit date from the §10.4 picker — overrides the chrono-parsed date. */
  const [pickedDue, setPickedDue] = useState<{ dueAt: string; isAllDay: boolean } | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const ds = useDataSource();
  const createTask = useCreateTask();
  const { data: lists } = useLists();
  const { data: tags } = useTags();

  const parsed = useMemo(() => parseQuickAdd(text, ignoredIds), [text, ignoredIds]);

  const revert = (id: string) => {
    setIgnoredIds((prev) => new Set([...prev, id]));
  };

  async function submit() {
    if (!parsed.title || submitting) return;
    setSubmitting(true);
    try {
      // ~list token → the caller's list with that name, else the current target.
      const namedList = parsed.listName
        ? (lists ?? []).find((l) => l.name.toLowerCase() === parsed.listName?.toLowerCase())
        : undefined;

      // #tags → existing tags by name; unknown names are created on the fly
      // (the server dedupes case-insensitively).
      const tagIds = new Set(defaultTagIds);
      for (const name of parsed.tagNames) {
        const existing = (tags ?? []).find((t) => t.name.toLowerCase() === name.toLowerCase());
        if (existing) {
          tagIds.add(existing.id);
        } else {
          const created = await ds.createTag({ name });
          tagIds.add(created.id);
        }
      }

      // No explicit or parsed date on a date-scoped view → due today, all-day.
      const fallbackDue =
        defaultDueToday && !pickedDue && !parsed.dueAt
          ? { dueAt: allDayInstant(new Date()).toISOString(), isAllDay: true }
          : null;

      await createTask.mutateAsync({
        title: parsed.title,
        listId: namedList?.id ?? targetListId,
        priority: parsed.priority,
        dueAt: pickedDue?.dueAt ?? parsed.dueAt ?? fallbackDue?.dueAt,
        isAllDay: pickedDue ? pickedDue.isAllDay : fallbackDue ? true : parsed.isAllDay,
        tagIds: tagIds.size > 0 ? [...tagIds] : undefined,
      });
      setText('');
      setIgnoredIds(new Set());
      setPickedDue(null);
    } finally {
      setSubmitting(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') void submit();
  }

  /** Inline highlight segments: plain text + accent-tinted parsed tokens. */
  const segments = useMemo(() => {
    const parts: { key: string; text: string; token: boolean }[] = [];
    let cursor = 0;
    for (const t of parsed.tokens) {
      if (t.start > cursor) {
        parts.push({ key: `p${cursor}`, text: text.slice(cursor, t.start), token: false });
      }
      parts.push({ key: t.id + t.start, text: text.slice(t.start, t.end), token: true });
      cursor = t.end;
    }
    if (cursor < text.length) parts.push({ key: `p${cursor}`, text: text.slice(cursor), token: false });
    return parts;
  }, [text, parsed.tokens]);

  return (
    <div className="mb-3">
      <div
        className={`relative flex h-11 items-center gap-2 rounded border px-3 transition-colors ${
          focused ? 'border-accent bg-canvas' : 'border-transparent bg-surface'
        }`}
      >
        <div className="relative shrink-0">
          <button
            aria-label="Add from template"
            title="Add from template"
            onClick={() => setTemplateOpen((o) => !o)}
            className={templateOpen ? 'text-accent' : 'text-muted hover:text-text'}
          >
            <Plus size={16} />
          </button>
          {templateOpen && (
            <TemplatePicker
              listId={targetListId}
              listName={targetListName}
              onClose={() => setTemplateOpen(false)}
            />
          )}
        </div>
        <div className="relative h-full min-w-0 flex-1">
          {/* highlight overlay — same metrics as the input, sits underneath */}
          <div
            ref={overlayRef}
            aria-hidden
            className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre text-sm"
          >
            <span>
              {segments.map((s) =>
                s.token ? (
                  <span key={s.key} className="rounded-sm bg-accent-soft text-accent">
                    {s.text}
                  </span>
                ) : (
                  <span key={s.key} className="text-text">
                    {s.text}
                  </span>
                ),
              )}
            </span>
          </div>
          <input
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value === '') setIgnoredIds(new Set());
            }}
            onScroll={(e) => {
              if (overlayRef.current) overlayRef.current.scrollLeft = e.currentTarget.scrollLeft;
            }}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={`Add task to "${targetListName}"  —  try "pay rent tomorrow 9am !high #finance"`}
            className="relative h-full w-full bg-transparent text-sm text-transparent caret-[--caret] placeholder:text-faint focus:outline-none"
            style={{ ['--caret' as string]: '#E8E8E8' }}
            disabled={submitting}
          />
        </div>
        {/* §10.4 date-picker trigger — explicit date beats chrono parsing */}
        <div className="relative">
          <button
            aria-label="Pick due date"
            title="Pick due date"
            onClick={() => setDatePickerOpen((o) => !o)}
            className={`shrink-0 ${pickedDue ? 'text-accent' : 'text-muted hover:text-text'}`}
          >
            <CalendarDays size={15} />
          </button>
          {datePickerOpen && (
            <DatePickerPopover
              align="right"
              value={{
                dueAt: pickedDue?.dueAt,
                isAllDay: pickedDue?.isAllDay ?? false,
              }}
              onApply={(p) =>
                setPickedDue(p.dueAt ? { dueAt: p.dueAt, isAllDay: p.isAllDay } : null)
              }
              onClose={() => setDatePickerOpen(false)}
            />
          )}
        </div>
      </div>

      {/* parsed-token chips with revert */}
      {(parsed.tokens.length > 0 || pickedDue) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-1">
          {pickedDue && (
            <span className="flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">
              <CalendarDays size={12} />
              {format(new Date(pickedDue.dueAt), pickedDue.isAllDay ? 'd MMM' : 'd MMM HH:mm')}
              <button
                aria-label="Remove picked date"
                onClick={() => setPickedDue(null)}
                className="ml-0.5 text-accent hover:text-text"
              >
                <X size={11} />
              </button>
            </span>
          )}
          {parsed.tokens.map((t) => (
            <span
              key={t.id + t.start}
              className="flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent"
            >
              {TOKEN_ICON[t.type]}
              {t.label}
              <button
                aria-label={`Remove ${t.label}`}
                title="Keep as plain text"
                onClick={() => revert(t.id)}
                className="ml-0.5 text-accent hover:text-text"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
