/**
 * Comment composer with @mention autocomplete (plan.md §7.5).
 *
 * The backend (packages/shared parseMentions) matches `@email` or
 * `@displayName` (case-insensitive, not followed by a word char) against
 * workspace members and notifies those who can see the task. We insert the
 * member's display name (falling back to email) so the server-side matcher
 * fires. Autocomplete candidates are the project's members — the exact set the
 * backend will notify for a project task.
 */
import { useMemo, useRef, useState } from 'react';

import type { ProjectMember } from '../types';
import { memberLabel } from '../types';
import { Avatar } from './ui';

interface MentionState {
  /** Index of the '@' that opened the current query, or null when closed. */
  at: number;
  query: string;
}

export function CommentComposer({
  members,
  disabled,
  pending,
  onSubmit,
}: {
  members: ProjectMember[];
  disabled?: boolean;
  pending?: boolean;
  onSubmit: (body: string) => void;
}) {
  const [body, setBody] = useState('');
  const [mention, setMention] = useState<MentionState | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);

  const matches = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    return members
      .filter((m) => {
        if (q === '') return true;
        return (
          memberLabel(m).toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
        );
      })
      .slice(0, 6);
  }, [mention, members]);

  /** Recompute mention state from the caret position after any change. */
  function syncMention(value: string, caret: number) {
    // Look back from the caret for an '@' not preceded by a word char, with no
    // whitespace between it and the caret.
    const upto = value.slice(0, caret);
    const at = upto.lastIndexOf('@');
    if (at === -1) {
      setMention(null);
      return;
    }
    const before = at === 0 ? '' : upto[at - 1];
    const boundaryOk = at === 0 || /\s/.test(before ?? '');
    const query = upto.slice(at + 1);
    if (boundaryOk && !/\s/.test(query)) {
      setMention({ at, query });
      setActiveIdx(0);
    } else {
      setMention(null);
    }
  }

  function insertMention(m: ProjectMember) {
    if (!mention || !ref.current) return;
    const el = ref.current;
    const caret = el.selectionStart;
    // Prefer the display name; fall back to email. Both are matched server-side.
    const token = m.displayName ?? m.email;
    const next = `${body.slice(0, mention.at)}@${token} ${body.slice(caret)}`;
    setBody(next);
    setMention(null);
    // Restore focus + caret after the inserted mention.
    requestAnimationFrame(() => {
      el.focus();
      const pos = mention.at + token.length + 2;
      el.setSelectionRange(pos, pos);
    });
  }

  function submit() {
    const trimmed = body.trim();
    if (!trimmed || pending) return;
    onSubmit(trimmed);
    setBody('');
    setMention(null);
  }

  return (
    <div className="relative">
      <textarea
        ref={ref}
        value={body}
        disabled={disabled}
        placeholder={disabled ? 'You cannot comment on this task' : 'Add a comment… use @ to mention'}
        onChange={(e) => {
          setBody(e.target.value);
          syncMention(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={(e) => {
          if (mention && matches.length > 0) {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((i) => (i + 1) % matches.length);
              return;
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((i) => (i - 1 + matches.length) % matches.length);
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              const m = matches[activeIdx];
              if (m) insertMention(m);
              return;
            }
            if (e.key === 'Escape') {
              setMention(null);
              return;
            }
          }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
        className="min-h-16 w-full resize-y rounded border border-border bg-canvas px-2.5 py-2 text-sm text-text outline-none placeholder:text-faint focus:border-accent disabled:opacity-60"
      />

      {mention && matches.length > 0 && (
        <div className="absolute bottom-full left-0 z-30 mb-1 max-h-48 w-60 overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-popover">
          {matches.map((m, i) => (
            <button
              key={m.userId}
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(m);
              }}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                i === activeIdx ? 'bg-surface-hover' : ''
              } hover:bg-surface-hover`}
            >
              <Avatar user={m} size={18} />
              <span className="min-w-0 flex-1 truncate text-text">{memberLabel(m)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between">
        <span className="text-xs text-faint">⌘/Ctrl + Enter to send</span>
        <button
          type="button"
          disabled={disabled || pending || body.trim() === ''}
          onClick={submit}
          className="rounded bg-accent px-3 py-1 text-sm font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? 'Sending…' : 'Comment'}
        </button>
      </div>
    </div>
  );
}
