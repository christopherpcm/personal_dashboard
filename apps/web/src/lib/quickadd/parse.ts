import * as chrono from 'chrono-node';

import type { Priority } from '../../data/types';
import { allDayInstant } from '../dates';

/**
 * Natural-language quick-add parsing (plan.md §6.1):
 *   "pay rent tomorrow 9am !high #finance ~Bills"
 * → title "pay rent", due tomorrow 09:00, priority high, tag "finance",
 *   list "Bills". Parsed tokens are returned with character ranges so the
 *   input can highlight them; each token can be individually reverted
 *   (ignored), in which case its text stays part of the title.
 */

export type QuickAddTokenType = 'date' | 'priority' | 'tag' | 'list';

export interface QuickAddToken {
  /** Stable identity for revert across re-parses: `${type}:${normalized text}`. */
  id: string;
  type: QuickAddTokenType;
  /** [start, end) character range in the raw input. */
  start: number;
  end: number;
  /** Raw matched substring (including the marker character). */
  text: string;
  /** Human label for the chip row (e.g. "Tomorrow 9:00 AM", "High", "#finance"). */
  label: string;
}

export interface ParsedQuickAdd {
  /** Raw input minus accepted tokens, whitespace collapsed. */
  title: string;
  dueAt?: string;
  isAllDay?: boolean;
  priority?: Priority;
  tagNames: string[];
  listName?: string;
  tokens: QuickAddToken[];
}

const PRIORITY_RE = /(^|\s)(!(high|medium|med|low|none))(?=\s|$)/gi;
const TAG_RE = /(^|\s)(#([\p{L}\p{N}_/-]+))(?=\s|$)/giu;
const LIST_RE = /(^|\s)(~([\p{L}\p{N}_-]+))(?=\s|$)/giu;

const PRIORITY_MAP: Record<string, Priority> = {
  high: 'high',
  medium: 'med',
  med: 'med',
  low: 'low',
  none: 'none',
};

const tokenId = (type: QuickAddTokenType, text: string): string =>
  `${type}:${text.trim().toLowerCase()}`;

function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

function fmtDue(date: Date, allDay: boolean): string {
  const dateLabel = date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
  if (allDay) return dateLabel;
  const timeLabel = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${dateLabel} ${timeLabel}`;
}

/**
 * Parse the quick-add input. `ignored` holds token ids the user reverted —
 * those matches stay in the title untouched.
 */
export function parseQuickAdd(
  raw: string,
  ignored: ReadonlySet<string> = new Set(),
): ParsedQuickAdd {
  const tokens: QuickAddToken[] = [];
  let priority: Priority | undefined;
  const tagNames: string[] = [];
  let listName: string | undefined;

  const collect = (
    re: RegExp,
    type: QuickAddTokenType,
    onAccept: (value: string, token: QuickAddToken) => boolean,
  ) => {
    re.lastIndex = 0;
    for (let m = re.exec(raw); m; m = re.exec(raw)) {
      const lead = m[1] ?? '';
      const text = m[2] ?? '';
      const value = m[3] ?? '';
      const start = m.index + lead.length;
      const token: QuickAddToken = {
        id: tokenId(type, text),
        type,
        start,
        end: start + text.length,
        text,
        label: text,
      };
      if (ignored.has(token.id)) continue;
      if (onAccept(value, token)) tokens.push(token);
    }
  };

  collect(PRIORITY_RE, 'priority', (value, token) => {
    if (priority !== undefined) return false; // first priority wins
    priority = PRIORITY_MAP[value.toLowerCase()];
    token.label = `Priority: ${value[0]?.toUpperCase()}${value.slice(1).toLowerCase()}`;
    return true;
  });

  collect(TAG_RE, 'tag', (value, token) => {
    if (tokens.some((t) => t.type === 'tag' && overlaps(t, token))) return false;
    tagNames.push(value);
    token.label = `#${value}`;
    return true;
  });

  collect(LIST_RE, 'list', (value, token) => {
    if (listName !== undefined) return false; // first list wins
    listName = value.trim();
    token.label = `List: ${listName}`;
    return true;
  });

  // Date parsing runs on the text with marker tokens blanked out so "#may"
  // or "~June" never confuse chrono.
  let dateInput = raw;
  for (const t of tokens) {
    dateInput = dateInput.slice(0, t.start) + ' '.repeat(t.end - t.start) + dateInput.slice(t.end);
  }
  let dueAt: string | undefined;
  let isAllDay: boolean | undefined;
  const results = chrono.parse(dateInput, new Date(), { forwardDate: true });
  for (const result of results) {
    const candidate = {
      start: result.index,
      end: result.index + result.text.length,
    };
    if (tokens.some((t) => overlaps(t, candidate))) continue;
    const token: QuickAddToken = {
      id: tokenId('date', result.text),
      type: 'date',
      start: candidate.start,
      end: candidate.end,
      text: result.text,
      label: '',
    };
    if (ignored.has(token.id)) continue;
    const date = result.start.date();
    isAllDay = !result.start.isCertain('hour');
    // "tomorrow" (no time) is an all-day date -> anchor at noon UTC so the
    // calendar date is identical in every timezone.
    dueAt = (isAllDay ? allDayInstant(date) : date).toISOString();
    token.label = fmtDue(date, isAllDay);
    tokens.push(token);
    break; // one due date
  }

  // Title = raw minus accepted token ranges, whitespace collapsed.
  const sorted = [...tokens].sort((a, b) => a.start - b.start);
  let title = '';
  let cursor = 0;
  for (const t of sorted) {
    title += raw.slice(cursor, t.start);
    cursor = t.end;
  }
  title += raw.slice(cursor);
  title = title.replace(/\s+/g, ' ').trim();

  return { title, dueAt, isAllDay, priority, tagNames, listName, tokens: sorted };
}

export interface ParsedDateAndPriority {
  /** Raw input minus the recognized date/priority tokens, whitespace collapsed. */
  title: string;
  dueAt?: string;
  isAllDay?: boolean;
  priority?: Priority;
}

/**
 * Parse ONLY chrono dates + `!priority` from `raw`, strip the recognized
 * tokens, and return the cleaned title. Deliberately does NOT touch `#tag` or
 * `~list` markers — in project context those are personal, owner-scoped
 * concepts, so they must stay literal text in the title.
 */
export function parseDateAndPriority(raw: string): ParsedDateAndPriority {
  const ranges: { start: number; end: number }[] = [];
  let priority: Priority | undefined;

  // First `!priority` wins (same rule as the full quick-add parser).
  PRIORITY_RE.lastIndex = 0;
  for (let m = PRIORITY_RE.exec(raw); m; m = PRIORITY_RE.exec(raw)) {
    if (priority !== undefined) break;
    const lead = m[1] ?? '';
    const text = m[2] ?? '';
    const value = m[3] ?? '';
    const start = m.index + lead.length;
    priority = PRIORITY_MAP[value.toLowerCase()];
    ranges.push({ start, end: start + text.length });
  }

  // Blank the priority token so "!low" etc. never confuses chrono.
  let dateInput = raw;
  for (const r of ranges) {
    dateInput = dateInput.slice(0, r.start) + ' '.repeat(r.end - r.start) + dateInput.slice(r.end);
  }
  let dueAt: string | undefined;
  let isAllDay: boolean | undefined;
  const [first] = chrono.parse(dateInput, new Date(), { forwardDate: true });
  if (first) {
    ranges.push({ start: first.index, end: first.index + first.text.length });
    isAllDay = !first.start.isCertain('hour');
    dueAt = first.start.date().toISOString();
  }

  const sorted = ranges.sort((a, b) => a.start - b.start);
  let title = '';
  let cursor = 0;
  for (const r of sorted) {
    title += raw.slice(cursor, r.start);
    cursor = r.end;
  }
  title += raw.slice(cursor);
  title = title.replace(/\s+/g, ' ').trim();

  return { title, dueAt, isAllDay, priority };
}

export interface ParsedProjectTaskInput {
  title: string;
  dueAt?: string;
  priority?: Priority;
}

/**
 * Project-task convenience over {@link parseDateAndPriority}: normalizes an
 * all-day due date to the start of the local day. Project tasks have no
 * separate all-day flag, so this mirrors the personal all-day convention
 * (an undated/all-day due lands at local midnight → the right calendar day).
 */
export function parseProjectTaskInput(raw: string): ParsedProjectTaskInput {
  const { title, dueAt, isAllDay, priority } = parseDateAndPriority(raw);
  let due = dueAt;
  if (due && isAllDay) {
    const d = new Date(due);
    d.setHours(0, 0, 0, 0);
    due = d.toISOString();
  }
  return { title, dueAt: due, priority };
}
