/**
 * Full multi-condition filter builder (plan.md §6.2): any number of
 * conditions (list / tag / priority / date / keyword — up to the backend's
 * cap of 20) combined with AND/OR. Upgrades the compact Wave 1 dialog while
 * emitting exactly the shared filterRulesSchema shape.
 */
import { Plus, X } from 'lucide-react';
import { useState } from 'react';

import type { FilterCondition, FilterRules, List, Priority, Tag } from '../../data/types';

const MAX_CONDITIONS = 20;

const FIELD_LABELS: Record<FilterCondition['field'], string> = {
  list: 'List',
  tag: 'Tag',
  priority: 'Priority',
  date: 'Date',
  keyword: 'Keyword',
};

const DATE_PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'next7', label: 'Next 7 days' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'nodate', label: 'No date' },
] as const;

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'high', label: 'High' },
  { value: 'med', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'None' },
];

function defaultCondition(field: FilterCondition['field']): FilterCondition {
  switch (field) {
    case 'list':
      return { field: 'list', listIds: [] };
    case 'tag':
      return { field: 'tag', tagIds: [] };
    case 'priority':
      return { field: 'priority', priorities: [] };
    case 'date':
      return { field: 'date', preset: 'today' };
    case 'keyword':
      return { field: 'keyword', keyword: '' };
  }
}

/** A condition is submittable when its value set is non-empty. */
function conditionComplete(c: FilterCondition): boolean {
  switch (c.field) {
    case 'list':
      return c.listIds.length > 0;
    case 'tag':
      return c.tagIds.length > 0;
    case 'priority':
      return c.priorities.length > 0;
    case 'date':
      return true;
    case 'keyword':
      return c.keyword.trim().length > 0;
  }
}

function TogglePill({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full px-2.5 py-0.5 text-xs transition-colors ${
        active ? 'bg-accent-soft text-accent' : 'bg-surface-hover text-muted hover:text-text'
      }`}
    >
      {label}
    </button>
  );
}

const selectClass =
  'h-7 rounded border border-border bg-canvas px-1.5 text-xs text-text focus:border-accent focus:outline-none';

function ConditionEditor({
  condition,
  lists,
  tags,
  onChange,
  onRemove,
}: {
  condition: FilterCondition;
  lists: List[];
  tags: Tag[];
  onChange: (next: FilterCondition) => void;
  onRemove: () => void;
}) {
  return (
    <div className="rounded border border-border bg-canvas p-2">
      <div className="mb-1.5 flex items-center gap-2">
        <select
          value={condition.field}
          onChange={(e) => onChange(defaultCondition(e.target.value as FilterCondition['field']))}
          aria-label="Condition field"
          className={selectClass}
        >
          {(Object.keys(FIELD_LABELS) as FilterCondition['field'][]).map((f) => (
            <option key={f} value={f}>
              {FIELD_LABELS[f]}
            </option>
          ))}
        </select>
        <span className="flex-1 text-[11px] text-faint">
          {condition.field === 'list' || condition.field === 'tag'
            ? 'matches any selected'
            : condition.field === 'priority'
              ? 'is any of'
              : condition.field === 'date'
                ? 'is'
                : 'contains'}
        </span>
        <button
          aria-label="Remove condition"
          onClick={onRemove}
          className="text-faint hover:text-overdue"
        >
          <X size={14} />
        </button>
      </div>

      {condition.field === 'list' && (
        <div className="flex flex-wrap gap-1.5">
          {lists.map((l) => (
            <TogglePill
              key={l.id}
              label={l.name}
              active={condition.listIds.includes(l.id)}
              onClick={() =>
                onChange({
                  ...condition,
                  listIds: condition.listIds.includes(l.id)
                    ? condition.listIds.filter((id) => id !== l.id)
                    : [...condition.listIds, l.id],
                })
              }
            />
          ))}
          {lists.length === 0 && <span className="text-xs text-faint">No lists yet</span>}
        </div>
      )}

      {condition.field === 'tag' && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <TogglePill
              key={t.id}
              label={`#${t.name}`}
              active={condition.tagIds.includes(t.id)}
              onClick={() =>
                onChange({
                  ...condition,
                  tagIds: condition.tagIds.includes(t.id)
                    ? condition.tagIds.filter((id) => id !== t.id)
                    : [...condition.tagIds, t.id],
                })
              }
            />
          ))}
          {tags.length === 0 && <span className="text-xs text-faint">No tags yet</span>}
        </div>
      )}

      {condition.field === 'priority' && (
        <div className="flex flex-wrap gap-1.5">
          {PRIORITIES.map((p) => (
            <TogglePill
              key={p.value}
              label={p.label}
              active={condition.priorities.includes(p.value)}
              onClick={() =>
                onChange({
                  ...condition,
                  priorities: condition.priorities.includes(p.value)
                    ? condition.priorities.filter((x) => x !== p.value)
                    : [...condition.priorities, p.value],
                })
              }
            />
          ))}
        </div>
      )}

      {condition.field === 'date' && (
        <select
          value={condition.preset}
          onChange={(e) =>
            onChange({ ...condition, preset: e.target.value as typeof condition.preset })
          }
          aria-label="Date preset"
          className={`${selectClass} w-full`}
        >
          {DATE_PRESETS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      )}

      {condition.field === 'keyword' && (
        <input
          value={condition.keyword}
          onChange={(e) => onChange({ ...condition, keyword: e.target.value })}
          placeholder="Keyword (title or description)"
          aria-label="Keyword"
          className="h-7 w-full rounded border border-border bg-canvas px-2 text-xs text-text placeholder:text-faint focus:border-accent focus:outline-none"
        />
      )}
    </div>
  );
}

export function FilterBuilder({
  rules,
  lists,
  tags,
  onChange,
}: {
  rules: FilterRules;
  lists: List[];
  tags: Tag[];
  onChange: (next: FilterRules) => void;
}) {
  const [nextField, setNextField] = useState<FilterCondition['field']>('list');

  const setCondition = (index: number, next: FilterCondition) => {
    const conditions = rules.conditions.map((c, i) => (i === index ? next : c));
    onChange({ ...rules, conditions });
  };
  const removeCondition = (index: number) => {
    onChange({ ...rules, conditions: rules.conditions.filter((_, i) => i !== index) });
  };
  const addCondition = () => {
    if (rules.conditions.length >= MAX_CONDITIONS) return;
    onChange({ ...rules, conditions: [...rules.conditions, defaultCondition(nextField)] });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs text-muted">
        Match
        <select
          value={rules.combinator}
          onChange={(e) => onChange({ ...rules, combinator: e.target.value as 'and' | 'or' })}
          aria-label="Combinator"
          className={selectClass}
        >
          <option value="and">all conditions (AND)</option>
          <option value="or">any condition (OR)</option>
        </select>
      </div>

      {rules.conditions.map((c, i) => (
        <ConditionEditor
          key={i}
          condition={c}
          lists={lists}
          tags={tags}
          onChange={(next) => setCondition(i, next)}
          onRemove={() => removeCondition(i)}
        />
      ))}
      {rules.conditions.length === 0 && (
        <p className="rounded bg-surface-hover/50 px-2 py-2 text-xs text-faint">
          No conditions yet — the filter would match every task. Add one below.
        </p>
      )}

      <div className="flex items-center gap-2">
        <select
          value={nextField}
          onChange={(e) => setNextField(e.target.value as FilterCondition['field'])}
          aria-label="New condition field"
          className={selectClass}
        >
          {(Object.keys(FIELD_LABELS) as FilterCondition['field'][]).map((f) => (
            <option key={f} value={f}>
              {FIELD_LABELS[f]}
            </option>
          ))}
        </select>
        <button
          onClick={addCondition}
          disabled={rules.conditions.length >= MAX_CONDITIONS}
          className="flex items-center gap-1 rounded border border-border px-2 py-1 text-xs text-text hover:bg-surface-hover disabled:opacity-50"
        >
          <Plus size={13} /> Add condition
        </button>
      </div>
    </div>
  );
}

/** True when every condition carries a usable value (submit gate). */
export function rulesComplete(rules: FilterRules): boolean {
  return rules.conditions.every(conditionComplete);
}
